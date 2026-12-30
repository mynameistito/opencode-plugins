import { setTimeout as delay } from "node:timers/promises";

import { Effect, Exit } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readConnectedUsage } from "@/codex-connection.ts";
import { fetchProviderEffect } from "@/providers.ts";
import { ProviderRuntimeLive } from "@/providers/runtime/index.ts";
import { connectedUsage } from "@/rpc.ts";

import { installFetchMock, resetFetchMock } from "./providers/helpers.ts";

const setupServer = (
  credential:
    | { type: string; access?: string; metadata?: { accountID: string } }
    | undefined
) => {
  const active = vi
    .fn<(provider: string) => Promise<{ id: string } | undefined>>()
    .mockResolvedValue(credential ? { id: "active" } : undefined);

  const resolve = vi
    .fn<(connection: { id: string }) => Promise<typeof credential>>()
    .mockResolvedValue(credential);

  const call = (signal: AbortSignal) =>
    readConnectedUsage({ active, resolve }, signal);

  return { active, call, resolve };
};

describe("Codex connection", () => {
  afterEach(resetFetchMock);

  it("shows active OAuth usage without file credentials and returns only quota fields", async () => {
    const fetchMock = installFetchMock(
      Response.json({
        private_field: "omit",
        plan_type: "plus",
        rate_limit: {
          primary_window: { used_percent: 23, private_field: "omit" },
        },
      })
    );

    const { active, call, resolve } = setupServer({
      type: "oauth",
      access: "synthetic",
      metadata: { accountID: "selected" },
    });

    const rpc = vi.fn<typeof call>(call);

    const usage = await Effect.runPromise(
      fetchProviderEffect(
        "codex",
        undefined,
        {},
        1000,
        connectedUsage(rpc)
      ).pipe(Effect.provide(ProviderRuntimeLive))
    );

    expect(active).toHaveBeenCalledWith("openai");
    expect(resolve).toHaveBeenCalledWith({ id: "active" });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "https://chatgpt.com/backend-api/wham/usage",
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({
          Authorization: "Bearer synthetic",
          "ChatGPT-Account-Id": "selected",
        }),
      })
    );

    const output = await rpc.mock.results[0]?.value;

    expect(output).toStrictEqual({
      usage: {
        plan_type: "plus",
        rate_limit: { primary_window: { used_percent: 23 } },
      },
    });
    expect(usage).toMatchObject({
      tierName: "plus",
      windows: [{ label: "usage" }],
    });
  });

  it.each([undefined, { type: "api" }, { type: "oauth", access: "opaque" }])(
    "allows legacy lookup for an unusable connection %j",
    async (credential) => {
      const { call } = setupServer(credential);

      const fetchMock = installFetchMock(
        Response.json({
          plan_type: "legacy",
          rate_limit: { primary_window: { used_percent: 11 } },
        })
      );

      const usage = await Effect.runPromise(
        fetchProviderEffect(
          "codex",
          undefined,
          { openai: { access: "legacy", accountId: "fallback" } },
          1000,
          connectedUsage(call)
        ).pipe(Effect.provide(ProviderRuntimeLive))
      );

      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
        headers: {
          Authorization: "Bearer legacy",
          "ChatGPT-Account-Id": "fallback",
        },
      });
      expect(usage.tierName).toBe("legacy");
    }
  );

  it.each(["rpc.unavailable", "rpc.method_not_found"])(
    "keeps TUI-only installs working on %s",
    async (type) => {
      const call = vi.fn<() => Promise<never>>().mockRejectedValue({ type });

      await expect(
        Effect.runPromise(connectedUsage(call)(1000))
      ).resolves.toBeNull();
    }
  );

  it("does not silently switch accounts after a server error", async () => {
    const call = vi
      .fn<() => Promise<never>>()
      .mockRejectedValue({ type: "rpc.internal" });

    expect(
      Exit.isFailure(await Effect.runPromiseExit(connectedUsage(call)(1000)))
    ).toBeTruthy();
  });

  it("rejects non-object usage from the provider", async () => {
    installFetchMock(Response.json([]));

    const { call } = setupServer({
      type: "oauth",
      access: "synthetic",
      metadata: { accountID: "selected" },
    });

    await expect(call(new AbortController().signal)).rejects.toThrow(
      "Invalid Codex usage response"
    );
  });

  it.each([null, { usage: "invalid" }])(
    "rejects malformed RPC output %j",
    async (output) => {
      const read = connectedUsage(() => Promise.resolve(output));

      expect(
        Exit.isFailure(await Effect.runPromiseExit(read(1000)))
      ).toBeTruthy();
    }
  );

  it("cancels a stalled RPC when the provider timeout expires", async () => {
    const call = vi.fn<(signal: AbortSignal) => Promise<void>>((signal) =>
      delay(5000, undefined, { signal })
    );

    const result = await Effect.runPromiseExit(connectedUsage(call)(20));

    expect(Exit.isFailure(result)).toBeTruthy();
    expect(call.mock.calls[0]?.[0].aborted).toBeTruthy();
  });

  it("skips the server for custom endpoints", async () => {
    const call = vi.fn<() => Promise<never>>();

    const fetchMock = installFetchMock(
      Response.json({ rate_limit: { primary_window: { used_percent: 12 } } })
    );

    await Effect.runPromise(
      fetchProviderEffect(
        "codex",
        { baseUrl: "https://example.org", apiKey: "explicit" },
        {},
        1000,
        connectedUsage(call)
      ).pipe(Effect.provide(ProviderRuntimeLive))
    );

    expect(call).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
