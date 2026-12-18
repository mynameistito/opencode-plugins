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

    expect(JSON.stringify(output)).toBe(
      JSON.stringify({
        usage: {
          plan_type: "plus",
          rate_limit: { primary_window: { used_percent: 23 } },
        },
      })
    );
    expect(usage).toMatchObject({
      tierName: "plus",
      windows: [{ label: "usage" }],
    });
  });

  it.each([undefined, { type: "api" }, { type: "oauth", access: "opaque" }])(
    "allows legacy lookup for an unusable connection %j",
    async (credential) => {
      const { call } = setupServer(credential);
      await expect(
        Effect.runPromise(connectedUsage(call)(1000))
      ).resolves.toBeNull();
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
