import { Clock, Effect, Redacted, Result } from "effect";

import {
  MissingProviderCredentialsError,
  ProviderResponseDecodeError,
  ProviderTransportError,
} from "@/errors.ts";
import type { ProviderError } from "@/errors.ts";
import { limitLabelForWindow } from "@/format.ts";
import type { ProviderDefinition } from "@/providers/definition.ts";
import { isJsonNumber, isJsonString } from "@/providers/json.ts";
import { ProviderEnvironment } from "@/providers/runtime/environment.ts";
import { ProviderFileSystem } from "@/providers/runtime/filesystem.ts";
import { ProviderHttpClient } from "@/providers/runtime/http.ts";
import type { ProviderHttp } from "@/providers/runtime/http.ts";
import { ProviderRuntimeLive } from "@/providers/runtime/index.ts";
import type {
  OpenCodeAuth,
  CodexProviderConfig,
  ProviderUsage,
  UsageWindow,
} from "@/types.ts";
import {
  parseUsagePercentage,
  percentageQuota,
  resetInstantOrNull,
  unknownQuota,
} from "@/usage.ts";
import type { JsonObject, JsonValue } from "@/utils.ts";
import { isRecord } from "@/utils.ts";
import { resolveHttpsBaseUrl } from "@/utils/url.ts";

/** Default ChatGPT backend base URL used for Codex usage requests. */
export const DEFAULT_CODEX_BASE_URL = "https://chatgpt.com/backend-api";

interface CodexRateLimitWindow {
  readonly used_percent?: number;
  readonly limit_window_seconds?: number;
  readonly reset_at?: number;
}

interface CodexRateLimit {
  readonly primary_window?: CodexRateLimitWindow;
  readonly secondary_window?: CodexRateLimitWindow;
}

interface CodexPayload {
  readonly rate_limit?: CodexRateLimit;
  readonly rate_limit_reset_credits?: { readonly available_count?: number };
  readonly plan_type?: string;
}

interface CodexAuthPayload {
  readonly tokens: {
    readonly access_token?: JsonValue;
    readonly account_id?: JsonValue;
  };
}

interface CodexCredentials {
  readonly access: Redacted.Redacted<string>;
  readonly accountId: Redacted.Redacted<string>;
}

const parseCodexAuth = (value: JsonObject): CodexAuthPayload | null => {
  if (!isRecord(value.tokens)) {
    return null;
  }

  return {
    tokens: {
      access_token: value.tokens.access_token,
      account_id: value.tokens.account_id,
    },
  };
};

const parseCodexWindow = (window: JsonObject): CodexRateLimitWindow | null => {
  if (window.used_percent !== undefined && !isJsonNumber(window.used_percent)) {
    return null;
  }

  // OpenCode validates RPC output before serialization. Omit absent fields.
  return {
    ...(isJsonNumber(window.limit_window_seconds) && {
      limit_window_seconds: window.limit_window_seconds,
    }),
    ...(isJsonNumber(window.reset_at) && { reset_at: window.reset_at }),
    ...(isJsonNumber(window.used_percent) && {
      used_percent: window.used_percent,
    }),
  };
};

export const parseCodexPayload = (value: JsonObject): CodexPayload => {
  const rateLimit = isRecord(value.rate_limit) ? value.rate_limit : undefined;

  const primary = isRecord(rateLimit?.primary_window)
    ? parseCodexWindow(rateLimit.primary_window)
    : null;

  const secondary = isRecord(rateLimit?.secondary_window)
    ? parseCodexWindow(rateLimit.secondary_window)
    : null;

  const credits = value.rate_limit_reset_credits;

  return {
    ...(isJsonString(value.plan_type) && { plan_type: value.plan_type }),
    ...(rateLimit && {
      rate_limit: {
        ...(primary && { primary_window: primary }),
        ...(secondary && { secondary_window: secondary }),
      },
    }),
    ...(isRecord(credits) &&
      isJsonNumber(credits.available_count) && {
        rate_limit_reset_credits: { available_count: credits.available_count },
      }),
  };
};

const resetCreditsFromPayload = (payload: CodexPayload): number | null => {
  const credits = payload.rate_limit_reset_credits;
  const availableCount = credits?.available_count;

  return availableCount !== undefined &&
    Number.isFinite(availableCount) &&
    availableCount >= 0
    ? availableCount
    : null;
};

/**
 * Reads Codex credentials from the Codex CLI auth file.
 *
 * @param authPath - Optional path override. Defaults to `~/.codex/auth.json`.
 * @returns Access token and ChatGPT account ID required by the Codex usage API.
 * @throws {Error} When the auth file is missing or does not contain credentials.
 * @throws {TypeError} When the auth file contains credentials with invalid types.
 */
const readCodexAuthFile = (
  authPath: string | undefined
): Effect.Effect<
  CodexCredentials,
  | MissingProviderCredentialsError
  | ProviderResponseDecodeError
  | ProviderTransportError,
  ProviderEnvironment | ProviderFileSystem
> =>
  Effect.gen(function* loadCodexAuthFile() {
    const files = yield* ProviderFileSystem;
    const environment = yield* ProviderEnvironment;

    const auth = yield* files.readJson({
      path: authPath ?? "~/.codex/auth.json",
      providerID: "codex",
    });

    const parsedAuth = isRecord(auth) ? parseCodexAuth(auth) : null;

    if (!parsedAuth) {
      return yield* new MissingProviderCredentialsError({
        operation: "read-auth",
        providerID: "codex",
      });
    }

    const access = environment.credential(parsedAuth.tokens.access_token);
    const accountId = environment.credential(parsedAuth.tokens.account_id);

    if (!access || !accountId) {
      return yield* new MissingProviderCredentialsError({
        operation: "read-auth",
        providerID: "codex",
      });
    }

    return { access, accountId };
  });

/**
 * Loads fallback credentials in configured precedence order.
 *
 * An explicit auth file wins over an API key, and an API key wins over the
 * default Codex auth file. This preserves the credential order used before
 * retrying rejected OpenCode credentials.
 */
const loadCodexFallbackCredentials = (
  config: CodexProviderConfig | undefined,
  isOfficialHost: boolean,
  openCodeAccountId: Redacted.Redacted<string> | undefined,
  configuredAccess: Redacted.Redacted<string> | undefined
) =>
  Effect.gen(function* loadFallbackCredentials() {
    if (config?.authPath) {
      return yield* readCodexAuthFile(config.authPath);
    }

    if (configuredAccess) {
      return {
        access: configuredAccess,
        accountId: isOfficialHost
          ? (openCodeAccountId ?? Redacted.make("configured"))
          : Redacted.make("configured"),
      };
    }

    return yield* readCodexAuthFile(globalThis.undefined);
  });

const loadCodexCredentials = (
  config: CodexProviderConfig | undefined,
  isOfficialHost: boolean,
  openCodeAccess: Redacted.Redacted<string> | undefined,
  openCodeAccountId: Redacted.Redacted<string> | undefined,
  configuredAccess: Redacted.Redacted<string> | undefined
) =>
  Effect.gen(function* loadCredentials() {
    if (!isOfficialHost && !config?.authPath && !configuredAccess) {
      return yield* new MissingProviderCredentialsError({
        operation: "fetch-usage",
        providerID: "codex",
      });
    }

    if (isOfficialHost && openCodeAccess && openCodeAccountId) {
      return { access: openCodeAccess, accountId: openCodeAccountId };
    }

    return yield* loadCodexFallbackCredentials(
      config,
      isOfficialHost,
      openCodeAccountId,
      configuredAccess
    );
  });

/**
 * Converts a raw Codex rate-limit window into the plugin's normalized shape.
 *
 * @param value - Unknown `primary_window` or `secondary_window` payload.
 * @param fallback - Label used when the provider does not report a known window
 *   length.
 * @returns A normalized usage window, or `null` for invalid payloads.
 */
const codexWindow = (
  value: CodexRateLimitWindow | undefined,
  fallback: string
): UsageWindow | null => {
  if (!value) {
    return null;
  }

  const parsedUsed = parseUsagePercentage(value.used_percent);

  if (value.used_percent !== undefined && Result.isFailure(parsedUsed)) {
    return null;
  }

  const used = Result.isSuccess(parsedUsed) ? parsedUsed.success : null;
  const windowSeconds = value.limit_window_seconds ?? 0;

  const resetAt = resetInstantOrNull(
    value.reset_at !== undefined && value.reset_at > 0
      ? new Date(value.reset_at * 1000)
      : null
  );

  return {
    kind: windowSeconds > 0 ? "rolling" : "other",
    label:
      windowSeconds > 0
        ? limitLabelForWindow(windowSeconds, fallback)
        : fallback,
    quota: used === null ? unknownQuota : percentageQuota(used),
    resetsAt: resetAt,
  };
};

const reportedWindowsAreInvalid = (
  rateLimit: CodexRateLimit | undefined,
  windows: readonly UsageWindow[]
): boolean =>
  rateLimit !== undefined &&
  (rateLimit.primary_window !== undefined ||
    rateLimit.secondary_window !== undefined) &&
  windows.length === 0;

type CodexUsageRequest = (
  credentials: CodexCredentials
) => Effect.Effect<JsonValue, ProviderError>;

export type ConnectedCodexUsage = (
  timeoutMs: number
) => Effect.Effect<JsonObject | null, ProviderError>;

export const requestCodexUsageJson = (
  http: ProviderHttp,
  baseUrl: string,
  timeoutMs: number,
  credentials: CodexCredentials
) =>
  http.requestJson({
    timeoutMs,
    headers: {
      Authorization: `Bearer ${Redacted.value(credentials.access)}`,
      "ChatGPT-Account-Id": Redacted.value(credentials.accountId),
      "User-Agent": "opencode-usage-limits",
    },
    method: "GET",
    providerID: "codex",
    url: `${baseUrl}/wham/usage`,
  });

const requestCodexUsage = (
  requestUsage: CodexUsageRequest,
  credentials: CodexCredentials,
  fallbackCredentials: ReturnType<typeof loadCodexFallbackCredentials>,
  canFallbackToCodexAuth: boolean
) =>
  Effect.gen(function* requestWithFallback() {
    const firstAttempt = yield* Effect.match(requestUsage(credentials), {
      onFailure: (error) => ({ error }),
      onSuccess: (data) => ({ data }),
    });

    if ("data" in firstAttempt) {
      return firstAttempt.data;
    }

    const unauthorizedResponse =
      firstAttempt.error instanceof ProviderTransportError &&
      firstAttempt.error.cause === "unauthorized";

    if (!canFallbackToCodexAuth || !unauthorizedResponse) {
      return yield* firstAttempt.error;
    }

    const fallback = yield* Effect.match(fallbackCredentials, {
      onFailure: () => ({ credentials: null }),
      onSuccess: (nextCredentials) => ({ credentials: nextCredentials }),
    });

    if (fallback.credentials === null) {
      return yield* firstAttempt.error;
    }

    return yield* requestUsage(fallback.credentials);
  });

/**
 * Fetches and normalizes Codex usage limits.
 *
 * Credentials are read from OpenCode auth when available, otherwise from the
 * Codex CLI auth file. The returned windows represent the primary and secondary
 * Codex rate-limit windows reported by ChatGPT's backend API.
 *
 * @param config - Optional Codex provider configuration.
 * @param openCodeAuth - Shared OpenCode auth payload.
 * @param timeoutMs - Request timeout in milliseconds.
 * @returns Normalized Codex usage data.
 * @throws {Error} When credentials are missing or the provider response is invalid.
 */
export const fetchCodexUsageEffect = (
  config: CodexProviderConfig | undefined,
  openCodeAuth: OpenCodeAuth,
  timeoutMs: number,
  connectedUsage?: ConnectedCodexUsage
): ReturnType<ProviderDefinition<"codex">["fetch"]> =>
  Effect.gen(function* runFetchCodexUsage() {
    const environment = yield* ProviderEnvironment;
    const http = yield* ProviderHttpClient;

    const baseUrl = resolveHttpsBaseUrl(
      config?.baseUrl,
      DEFAULT_CODEX_BASE_URL
    );

    const connectedPayload =
      baseUrl === DEFAULT_CODEX_BASE_URL && connectedUsage
        ? yield* connectedUsage(timeoutMs)
        : null;

    const payload =
      connectedPayload ??
      (yield* Effect.gen(function* requestWithFileAuth() {
        const isOfficialHost = baseUrl === DEFAULT_CODEX_BASE_URL;

        const openCodeAccess = environment.credential(
          openCodeAuth.openai?.access
        );

        const openCodeAccountId = environment.credential(
          openCodeAuth.openai?.accountId
        );

        const configuredAccess = environment.resolveCredential(config?.apiKey);

        const credentials = yield* loadCodexCredentials(
          config,
          isOfficialHost,
          openCodeAccess,
          openCodeAccountId,
          configuredAccess
        );

        return yield* requestCodexUsage(
          (currentCredentials) =>
            requestCodexUsageJson(http, baseUrl, timeoutMs, currentCredentials),
          credentials,
          loadCodexFallbackCredentials(
            config,
            isOfficialHost,
            openCodeAccountId,
            configuredAccess
          ),
          isOfficialHost &&
            openCodeAccess !== undefined &&
            openCodeAccountId !== undefined
        );
      }));

    const parsedPayload = isRecord(payload) ? parseCodexPayload(payload) : null;

    if (!parsedPayload) {
      return yield* new ProviderResponseDecodeError({
        cause: "schema",
        operation: "decode-response",
        providerID: "codex",
      });
    }

    const rateLimit = parsedPayload.rate_limit;
    const primaryWindow = codexWindow(rateLimit?.primary_window, "usage");

    const windows = [
      primaryWindow,
      codexWindow(rateLimit?.secondary_window, "secondary"),
    ].filter((item): item is UsageWindow => item !== null);

    if (!primaryWindow || reportedWindowsAreInvalid(rateLimit, windows)) {
      return yield* new ProviderResponseDecodeError({
        cause: "schema",
        operation: "decode-response",
        providerID: "codex",
      });
    }

    const resetCredits = resetCreditsFromPayload(parsedPayload);

    return {
      capturedAt: new Date(yield* Clock.currentTimeMillis),
      id: "codex",
      label: config?.label ?? "Codex",
      metadata: { resetCredits },
      tierName: parsedPayload.plan_type,
      windows,
    };
  });

/** Stable Promise export for direct consumers of the provider adapter. */
/**
 * Fetches Codex quota windows using credentials from the configured auth sources.
 *
 * @param config - Optional Codex provider settings and credential overrides.
 * @param openCodeAuth - Credentials available from OpenCode's shared auth file.
 * @param timeoutMs - Maximum duration of the provider request.
 * @returns Normalized Codex usage.
 */
export const fetchCodexUsage = (
  config: CodexProviderConfig | undefined,
  openCodeAuth: OpenCodeAuth,
  timeoutMs: number
): Promise<ProviderUsage<"codex">> =>
  Effect.runPromise(
    fetchCodexUsageEffect(config, openCodeAuth, timeoutMs).pipe(
      Effect.provide(ProviderRuntimeLive)
    )
  );

/** Plugin registration for the Codex provider adapter. */
/** Codex provider adapter and OpenCode provider-ID mapping. */
export const codexProvider = {
  defaultLabel: "Codex",
  displayOrder: 0,
  fetch: fetchCodexUsageEffect,
  footerWindowKind: "rolling",
  id: "codex",
  openCodeProviderIDs: ["openai"],
} as const satisfies ProviderDefinition<"codex">;
