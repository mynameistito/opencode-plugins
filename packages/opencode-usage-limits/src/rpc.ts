import { Rpc } from "@opencode/plugin/rpc";
import { Effect } from "effect";

import { ProviderTransportError } from "@/errors.ts";
import type { ConnectedCodexUsage } from "@/providers/codex.ts";
import { isRecord } from "@/utils.ts";

const transportError = () =>
  new ProviderTransportError({
    cause: "unknown",
    operation: "fetch-usage",
    providerID: "codex",
  });

export const connectedUsage =
  <T>(call: (signal: AbortSignal) => Promise<T>): ConnectedCodexUsage =>
  (timeoutMs) =>
    Effect.tryPromise({
      catch: transportError,
      try: async (signal) => {
        try {
          const result = await call(signal);

          if (
            isRecord(result) &&
            (result.usage === null || isRecord(result.usage))
          ) {
            return result.usage;
          }

          throw new Error("Invalid Codex usage RPC response");
        } catch (error) {
          // TUI-only installs have no server registration.
          if (
            isRecord(error) &&
            (error.type === "rpc.method_not_found" ||
              error.type === "rpc.unavailable")
          ) {
            return null;
          }

          throw error;
        }
      },
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () => Effect.fail(transportError()),
      })
    );

export const UsageLimitsRpc = Rpc.define({
  events: {},
  id: "mynameistito.usage-limits",
  methods: {
    codexUsage: {
      input: {
        additionalProperties: false,
        type: "object",
      },
      output: {
        additionalProperties: false,
        properties: {
          usage: { type: ["object", "null"] },
        },
        required: ["usage"],
        type: "object",
      },
    },
  },
});
