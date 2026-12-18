import { Effect, Redacted, Schema } from "effect";

import {
  DEFAULT_CODEX_BASE_URL,
  parseCodexPayload,
  requestCodexUsageJson,
} from "@/providers/codex.ts";
import {
  makeProviderHttpClient,
  ProviderHttpClient,
} from "@/providers/runtime/http.ts";
import { isRecord } from "@/utils.ts";

const codexHttp = makeProviderHttpClient((input, init) =>
  fetch(input, { ...init, redirect: "error" })
);

const isAccountId = Schema.is(Schema.NonEmptyString);

export const codexAccountId = (
  access: Redacted.Redacted<string>,
  accountId: string | undefined
): string | undefined => {
  if (accountId) {
    return accountId;
  }

  // Older credentials may only carry the routing ID in the access token.
  // This claim is used as a routing hint, never as proof of identity.
  const [, claims] = Redacted.value(access).split(".");

  if (claims) {
    try {
      const payload: unknown = JSON.parse(
        Buffer.from(claims, "base64url").toString("utf-8")
      );

      const auth = isRecord(payload)
        ? payload["https://api.openai.com/auth"]
        : null;

      const account = isRecord(auth) ? auth.chatgpt_account_id : null;

      return isAccountId(account) ? account : undefined;
    } catch {
      return undefined;
    }
  }

  return undefined;
};

interface Connections<C> {
  active: (id: string) => Promise<C | undefined>;
  resolve: (connection: C) => Promise<
    | {
        type: string;
        access?: string;
        metadata?: {
          readonly accountId?: unknown;
          readonly accountID?: unknown;
        };
      }
    | undefined
  >;
}

export const readConnectedUsage = async <C>(
  connections: Connections<C>,
  signal: AbortSignal
) => {
  const connection = await connections.active("openai");

  const credential = connection
    ? await connections.resolve(connection)
    : undefined;

  if (credential?.type !== "oauth" || !credential.access) {
    return { usage: null };
  }

  const access = Redacted.make(credential.access);

  const storedAccountId =
    credential.metadata?.accountId ?? credential.metadata?.accountID;

  const accountId = codexAccountId(
    access,
    isAccountId(storedAccountId) ? storedAccountId : undefined
  );

  if (!accountId) {
    return { usage: null };
  }

  const usage = await Effect.runPromise(
    Effect.gen(function* requestUsage() {
      const http = yield* ProviderHttpClient;

      return yield* requestCodexUsageJson(
        http,
        DEFAULT_CODEX_BASE_URL,
        10_000,
        {
          access,
          accountId: Redacted.make(accountId),
        }
      );
    }).pipe(Effect.provide(codexHttp)),
    { signal }
  );

  // Never send credentials, arbitrary provider fields, or response bodies
  // back to the TUI. Forward only the fields used by the quota display.
  if (!isRecord(usage)) {
    throw new Error("Invalid Codex usage response");
  }

  return { usage: parseCodexPayload(usage) };
};
