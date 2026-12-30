import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { fetchSyntheticUsage } from "@/providers/synthetic.ts";
import type { OpenCodeAuth } from "@/types.ts";

import { installFetchMock, resetFetchMock } from "./helpers.ts";

const authCases = [
  ["direct key", { key: "direct-key" }, "direct-key"],
  ["direct apiKey", { apiKey: "direct-api-key" }, "direct-api-key"],
  ["nested key", { synthetic: { key: "nested-key" } }, "nested-key"],
  [
    "nested apiKey",
    { synthetic: { apiKey: "nested-api-key" } },
    "nested-api-key",
  ],
] satisfies readonly (readonly [string, OpenCodeAuth, string])[];

describe("Synthetic provider", () => {
  afterEach(resetFetchMock);

  const nextTickAt = new Date(Date.now() + 90 * 60 * 1000).toISOString();

  const nextRegenAt = new Date(
    Date.now() + 3 * 24 * 60 * 60 * 1000
  ).toISOString();

  it.each([
    ["valid", JSON.stringify({ synthetic: { key: "file-key" } }), "file-key"],
    ["missing", undefined, "auth-key"],
    ["malformed", "{", "auth-key"],
  ])(
    "uses the %s configured auth file or falls back to OpenCode auth",
    async (_kind, contents, expectedKey) => {
      const authPath = path.join(
        tmpdir(),
        `oc-usage-limits-${crypto.randomUUID()}.json`
      );

      if (contents !== undefined) {
        await writeFile(authPath, contents);
      }

      try {
        const fetchMock = installFetchMock(
          Response.json({ rollingFiveHourLimit: { max: 1, remaining: 1 } })
        );

        await fetchSyntheticUsage(
          { authPath },
          { synthetic: { key: "auth-key" } },
          1000
        );

        expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
          headers: { Authorization: `Bearer ${expectedKey}` },
        });
      } finally {
        await rm(authPath, { force: true });
      }
    }
  );

  it("parses v3 rolling and weekly windows and sends a bearer header", async () => {
    const fetchMock = installFetchMock(
      Response.json({
        rollingFiveHourLimit: {
          nextTickAt,
          limited: false,
          max: 100,
          remaining: 40,
          tickPercent: 0.6,
        },
        weeklyTokenLimit: {
          nextRegenAt,
          percentRemaining: 75,
        },
      })
    );

    const usage = await fetchSyntheticUsage(
      { label: "Syn" },
      { synthetic: { key: "syn-test-key" } },
      1000
    );

    const [request] = fetchMock.mock.calls;

    const resetTimes = usage.windows.map((window) =>
      window.resetsAt?.getTime()
    );

    expect({
      init: request?.[1],
      url: request?.[0],
      usage: {
        id: usage.id,
        label: usage.label,
        windows: usage.windows.map((window) => ({
          label: window.label,
          quota: window.quota,
          reset: window.resetsAt?.toISOString(),
        })),
      },
    }).toMatchObject({
      init: {
        headers: {
          Accept: "application/json",
          Authorization: "Bearer syn-test-key",
        },
        method: "GET",
      },
      url: "https://api.synthetic.new/v2/quotas",
      usage: {
        id: "synthetic",
        label: "Syn",
        windows: [
          {
            label: "5h",
            quota: {
              current: 60,
              remainingPercent: 40,
              total: 100,
              usedPercent: 60,
            },
            reset: nextTickAt,
          },
          {
            label: "weekly",
            quota: { remainingPercent: 75, usedPercent: 25 },
            reset: nextRegenAt,
          },
        ],
      },
    });
    expect(resetTimes).toHaveLength(2);
    expect(Math.min(...resetTimes.map((time) => time ?? 0))).toBeGreaterThan(
      Date.now()
    );
  });

  it("shows the weekly plan without treating the legacy subscription as a 5h limit", async () => {
    installFetchMock(
      Response.json({
        planWeeklyLimit: {
          nextRegenAt,
          nextRegenPercent: 2,
          percentRemaining: 7.2,
        },
        subscription: { limit: 500, requests: 0, renewsAt: nextTickAt },
      })
    );

    const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

    expect(usage.windows).toMatchObject([
      {
        kind: "weekly",
        label: "weekly",
        quota: { _tag: "Percentage", usedPercent: 92.8 },
        resetsAt: new Date(nextRegenAt),
      },
    ]);
  });

  it("accepts an exhausted weekly plan on its own", async () => {
    installFetchMock(
      Response.json({ planWeeklyLimit: { percentRemaining: 0 } })
    );

    const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

    expect(usage.windows).toMatchObject([
      { kind: "weekly", quota: { usedPercent: 100 }, resetsAt: null },
    ]);
  });

  it.each([
    [30, 70],
    [101, 25],
  ])(
    "keeps the rolling limit and uses the first valid weekly limit for plan remaining %i",
    async (percentRemaining, usedPercent) => {
      installFetchMock(
        Response.json({
          planWeeklyLimit: { percentRemaining },
          rollingFiveHourLimit: { max: 100, remaining: 40 },
          weeklyTokenLimit: { percentRemaining: 75 },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

      expect(usage.windows).toMatchObject([
        { kind: "rolling", quota: { usedPercent: 60 } },
        { kind: "weekly", quota: { usedPercent } },
      ]);
    }
  );

  it("accepts apiKey under the synthetic block in OpenCode auth", async () => {
    const fetchMock = installFetchMock(
      Response.json({ subscription: { limit: 1, requests: 0 } })
    );

    const usage = await fetchSyntheticUsage(
      {},
      { synthetic: { apiKey: "syn-apikey-test" } },
      1000
    );

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { Authorization: "Bearer syn-apikey-test" },
    });
    expect(usage.id).toBe("synthetic");
    expect(usage.windows).toHaveLength(1);
  });

  it.each(authCases)(
    "accepts %s OpenCode auth",
    async (_name, openCodeAuth, expectedKey) => {
      const fetchMock = installFetchMock(
        Response.json({ rollingFiveHourLimit: { max: 1, remaining: 1 } })
      );

      await fetchSyntheticUsage(undefined, openCodeAuth, 1000);

      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
        headers: { Authorization: `Bearer ${expectedKey}` },
      });
    }
  );

  it("falls back to the legacy subscription bucket when v3 fields are missing", async () => {
    const renewsAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
    installFetchMock(
      Response.json({
        subscription: {
          renewsAt,
          limit: 200,
          requests: 50,
        },
      })
    );

    const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

    expect(usage.windows).toHaveLength(1);
    expect(usage.windows[0]).toMatchObject({
      label: "5h",
      quota: {
        current: 50,
        remainingPercent: 75,
        total: 200,
        usedPercent: 25,
      },
    });
    expect(usage.windows[0]?.resetsAt?.toISOString()).toBe(renewsAt);
  });

  it("prefers the v3 rollingFiveHourLimit over the legacy subscription bucket", async () => {
    const renewsAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
    installFetchMock(
      Response.json({
        rollingFiveHourLimit: {
          nextTickAt,
          limited: false,
          max: 200,
          remaining: 100,
          tickPercent: 0.05,
        },
        subscription: {
          renewsAt,
          limit: 100,
          requests: 50,
        },
        weeklyTokenLimit: {
          nextRegenAt,
          percentRemaining: 50,
        },
      })
    );

    const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

    expect(usage.windows).toHaveLength(2);
    expect(usage.windows[0]).toMatchObject({
      label: "5h",
      quota: {
        current: 100,
        remainingPercent: 50,
        total: 200,
        usedPercent: 50,
      },
    });
    expect(usage.windows[0]?.resetsAt?.toISOString()).toBe(nextTickAt);
    expect(usage.windows[1]).toMatchObject({
      label: "weekly",
      quota: { remainingPercent: 50, usedPercent: 50 },
    });
  });

  it("tolerates the legacy toolCallDiscounts alias and emits v3 windows", async () => {
    installFetchMock(
      Response.json({
        rollingFiveHourLimit: {
          nextTickAt,
          limited: true,
          max: 80,
          remaining: 10,
          tickPercent: 0.875,
        },
        toolCallDiscounts: {
          limit: 50,
          renewsAt: nextTickAt,
          requests: 20,
        },
        weeklyTokenLimit: {
          nextRegenAt,
          percentRemaining: 90,
        },
      })
    );

    const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

    expect(usage.windows).toHaveLength(2);
    expect(usage.windows[0]).toMatchObject({
      label: "5h",
      quota: { remainingPercent: 12.5, usedPercent: 87.5 },
    });
    expect(usage.windows[1]).toMatchObject({
      label: "weekly",
      quota: { remainingPercent: 90, usedPercent: 10 },
    });
  });

  it("resolves environment references when no other credential is available", async () => {
    process.env.OC_USAGE_LIMITS_SYNTHETIC_KEY = "env-syn-key";

    const fetchMock = installFetchMock(
      Response.json({
        rollingFiveHourLimit: {
          nextTickAt,
          limited: false,
          max: 50,
          remaining: 50,
          tickPercent: 0,
        },
      })
    );

    const usage = await fetchSyntheticUsage(
      { apiKey: "{env:OC_USAGE_LIMITS_SYNTHETIC_KEY}" },
      {},
      1000
    );

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { Authorization: "Bearer env-syn-key" },
    });
    expect(usage.windows).toHaveLength(1);
  });

  it("rejects missing keys and malformed responses", async () => {
    await expect(fetchSyntheticUsage(undefined, {}, 1000)).rejects.toThrow(
      "missing Synthetic key"
    );

    installFetchMock(Response.json([]));

    await expect(
      fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000)
    ).rejects.toThrow("invalid Synthetic usage");

    installFetchMock(Response.json({}));

    await expect(
      fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000)
    ).rejects.toThrow("invalid Synthetic usage");
  });

  it("ignores non-object quota buckets and malformed optional fields", async () => {
    installFetchMock(
      Response.json({
        rollingFiveHourLimit: [],
        subscription: [],
        weeklyTokenLimit: [],
      })
    );

    await expect(
      fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000)
    ).rejects.toThrow("invalid Synthetic usage");

    installFetchMock(
      Response.json({
        rollingFiveHourLimit: {
          max: "invalid",
          nextTickAt: 42,
          remaining: "invalid",
        },
        subscription: { limit: "invalid", renewsAt: 42, requests: "invalid" },
        weeklyTokenLimit: { nextRegenAt: 42, percentRemaining: "invalid" },
      })
    );

    await expect(
      fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000)
    ).rejects.toThrow("invalid Synthetic usage");
  });

  it("uses percentage quotas for fractional rolling counts", async () => {
    installFetchMock(
      Response.json({ rollingFiveHourLimit: { max: 2, remaining: 0.5 } })
    );

    const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

    expect(usage.windows[0]?.quota).toMatchObject({
      _tag: "Percentage",
      usedPercent: 75,
    });
  });

  it.each([
    { max: Number.POSITIVE_INFINITY, remaining: 10 },
    { max: 100, remaining: Number.NaN },
    { max: 100, remaining: -1 },
  ])("rejects invalid required counts %o", async (rollingFiveHourLimit) => {
    installFetchMock(Response.json({ rollingFiveHourLimit }));

    await expect(
      fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000)
    ).rejects.toThrow("invalid Synthetic usage");
  });

  it("omits an invalid weekly limit while retaining the rolling window", async () => {
    installFetchMock(
      Response.json({
        rollingFiveHourLimit: { max: 100, remaining: 50 },
        weeklyTokenLimit: { percentRemaining: 101 },
      })
    );

    const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

    expect(usage.windows).toHaveLength(1);
    expect(usage.windows[0]).toMatchObject({ label: "5h" });
  });

  it("rejects invalid legacy subscription limits", async () => {
    installFetchMock(
      Response.json({ subscription: { limit: 10, requests: 11 } })
    );

    await expect(
      fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000)
    ).rejects.toThrow("invalid Synthetic usage");
  });

  describe("window variants", () => {
    it("v3 rollingFiveHourLimit only (no weeklyTokenLimit)", async () => {
      installFetchMock(
        Response.json({
          rollingFiveHourLimit: {
            nextTickAt,
            limited: false,
            max: 100,
            remaining: 40,
            tickPercent: 0.6,
          },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

      expect(usage.windows).toHaveLength(1);
      expect(usage.windows[0]).toMatchObject({
        label: "5h",
        quota: { remainingPercent: 40, usedPercent: 60 },
      });
    });

    it("v3 with weeklyTokenLimit", async () => {
      installFetchMock(
        Response.json({
          rollingFiveHourLimit: {
            nextTickAt,
            limited: false,
            max: 100,
            remaining: 40,
            tickPercent: 0.6,
          },
          weeklyTokenLimit: {
            nextRegenAt,
            percentRemaining: 75,
          },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

      expect(usage.windows).toHaveLength(2);
      expect(usage.windows[0]).toMatchObject({
        label: "5h",
        quota: { remainingPercent: 40, usedPercent: 60 },
      });
      expect(usage.windows[1]).toMatchObject({
        label: "weekly",
        quota: { remainingPercent: 75, usedPercent: 25 },
      });
    });

    it("Legacy subscription only (no v3 fields)", async () => {
      const renewsAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
      installFetchMock(
        Response.json({
          subscription: {
            renewsAt,
            limit: 200,
            requests: 50,
          },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

      expect(usage.windows).toHaveLength(1);
      expect(usage.windows[0]).toMatchObject({
        label: "5h",
        quota: { remainingPercent: 75, usedPercent: 25 },
      });
    });

    it("v3 + legacy both present (v3 takes precedence)", async () => {
      const renewsAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
      installFetchMock(
        Response.json({
          rollingFiveHourLimit: {
            nextTickAt,
            limited: false,
            max: 200,
            remaining: 100,
            tickPercent: 0.05,
          },
          subscription: {
            renewsAt,
            limit: 100,
            requests: 50,
          },
          weeklyTokenLimit: {
            nextRegenAt,
            percentRemaining: 50,
          },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

      expect(usage.windows).toHaveLength(2);
      expect(usage.windows[0]).toMatchObject({
        label: "5h",
        quota: {
          current: 100,
          remainingPercent: 50,
          total: 200,
          usedPercent: 50,
        },
      });
      expect(usage.windows[0]?.resetsAt?.toISOString()).toBe(nextTickAt);
    });

    it("Zero remaining (remaining=0)", async () => {
      installFetchMock(
        Response.json({
          rollingFiveHourLimit: {
            nextTickAt,
            limited: true,
            max: 100,
            remaining: 0,
            tickPercent: 1,
          },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

      expect(usage.windows).toHaveLength(1);
      expect(usage.windows[0]).toMatchObject({
        label: "5h",
        quota: {
          current: 100,
          remainingPercent: 0,
          total: 100,
          usedPercent: 100,
        },
      });
    });

    it("current/total population (v3 path)", async () => {
      installFetchMock(
        Response.json({
          rollingFiveHourLimit: {
            nextTickAt,
            limited: false,
            max: 150,
            remaining: 45,
            tickPercent: 0.7,
          },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);

      expect(usage.windows).toHaveLength(1);
      expect(usage.windows[0]).toMatchObject({
        label: "5h",
        quota: {
          current: 105,
          remainingPercent: 30,
          total: 150,
          usedPercent: 70,
        },
      });
    });

    it("keeps fractional counts as accurate percentage-only usage", async () => {
      installFetchMock(
        Response.json({
          rollingFiveHourLimit: {
            max: 0.6,
            remaining: 0,
          },
        })
      );

      const usage = await fetchSyntheticUsage({ apiKey: "syn-key" }, {}, 1000);
      const quota = usage.windows[0]?.quota;

      expect(quota?._tag).toBe("Percentage");
      expect(
        Number(quota?._tag === "Percentage" ? quota.usedPercent : null)
      ).toBe(100);
    });
  });
});
