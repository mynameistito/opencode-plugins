import { RGBA } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { Result } from "effect";
/* @jsxImportSource @opentui/solid */
import { describe, expect, it } from "vitest";

import { BottomUsage, UsageLimitsPanel } from "@/components.tsx";
import type {
  ProviderDisplayConfig,
  ProviderState,
  ProviderUsage,
  UsageWindow,
} from "@/types.ts";
import {
  balanceQuota,
  parseUsageBalance,
  parseUsagePercentage,
  percentageQuota,
} from "@/usage.ts";

const color = RGBA.fromValues(1, 2, 3, 255);
const errorColor = RGBA.fromValues(220, 40, 40, 255);
const warningColor = RGBA.fromValues(220, 160, 40, 255);
const successColor = RGBA.fromValues(40, 180, 80, 255);

const theme = {
  text: {
    base: color,
    feedback: {
      error: { base: errorColor },
      success: { base: successColor },
      warning: { base: warningColor },
    },
    muted: color,
  },
};

const usageWindow = (overrides: Partial<UsageWindow> = {}): UsageWindow => ({
  kind: "rolling",
  label: "5h",
  quota: percentageQuota(Result.getOrThrow(parseUsagePercentage(42))),
  resetsAt: new Date("2026-06-23T12:00:00.000Z"),
  ...overrides,
});

const usage = (overrides: Partial<ProviderUsage> = {}): ProviderUsage => ({
  capturedAt: new Date("2026-06-23T11:00:00.000Z"),
  id: "codex",
  label: "Codex",
  windows: [usageWindow()],
  ...overrides,
});

const renderPanelText = async (
  states: ProviderState[],
  showErrors: boolean,
  lastRefreshAt: Date | null = null,
  providerDisplays: Readonly<
    Partial<Record<ProviderState["id"], ProviderDisplayConfig>>
  > = {}
): Promise<string> => {
  const setup = await testRender(
    () => (
      <UsageLimitsPanel
        diagnostics={[]}
        showErrors={showErrors}
        states={states}
        theme={theme}
        lastRefreshAt={lastRefreshAt}
        providerDisplays={providerDisplays}
      />
    ),
    { height: 12, width: 80 }
  );

  try {
    await setup.flush();

    return setup.captureCharFrame();
  } finally {
    setup.renderer.destroy();
  }
};

describe(UsageLimitsPanel, () => {
  it("renders diagnostics without providers and returns null when fully empty", async () => {
    const diagnosticSetup = await testRender(
      () => (
        <UsageLimitsPanel
          diagnostics={[{ kind: "config-read", message: "config unavailable" }]}
          showErrors
          states={[]}
          theme={theme}
          lastRefreshAt={null}
          providerDisplays={{}}
        />
      ),
      { height: 8, width: 80 }
    );

    try {
      await diagnosticSetup.flush();

      expect(diagnosticSetup.captureCharFrame()).toContain(
        "config unavailable"
      );
    } finally {
      diagnosticSetup.renderer.destroy();
    }

    const emptySetup = await testRender(
      () => (
        <UsageLimitsPanel
          showErrors
          states={[]}
          theme={theme}
          lastRefreshAt={null}
          providerDisplays={{}}
        />
      ),
      { height: 8, width: 80 }
    );

    try {
      await emptySetup.flush();

      expect(emptySetup.captureCharFrame()).not.toContain("Usage Limits");
    } finally {
      emptySetup.renderer.destroy();
    }
  });

  it("renders loading providers and filters cached data with no matching windows", async () => {
    const text = await renderPanelText(
      [
        { id: "codex", label: "Loading", status: "loading" },
        {
          id: "zai",
          label: "Cached",
          message: "unavailable",
          previous: usage({ windows: [] }),
          status: "error",
        },
      ],
      true
    );

    expect(text).toContain("Loading");
    expect(text).toContain("loading...");
    expect(text).not.toContain("Cached");
  });

  it("renders windows at warning and error quota percentages", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage({
            windows: [
              usageWindow({
                quota: percentageQuota(
                  Result.getOrThrow(parseUsagePercentage(70))
                ),
              }),
              usageWindow({
                label: "critical",
                quota: percentageQuota(
                  Result.getOrThrow(parseUsagePercentage(90))
                ),
              }),
            ],
          }),
          id: "codex",
          label: "Codex",
          stale: false,
          status: "ready",
        },
      ],
      true
    );

    expect(text).toContain("critical");
    expect(text).toContain("70% used");
    expect(text).toContain("90% used");
  });

  it("renders ready provider windows", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage(),
          id: "codex",
          label: "Codex",
          stale: false,
          status: "ready",
        },
      ],
      true
    );

    expect(text).toContain("Usage Limits");
    expect(text).toContain("Codex");
    expect(text).toContain("5h");
    expect(text).toContain("42%");
    expect(text).toContain("[█████░░░░░░░]");
  });

  it("renders a remaining balance without a percentage or progress bar", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage({
            windows: [
              usageWindow({
                label: "USD balance",
                quota: balanceQuota(
                  Result.getOrThrow(parseUsageBalance(12.34)),
                  "USD"
                ),
                resetsAt: null,
              }),
            ],
          }),
          id: "codex",
          label: "Codex",
          stale: false,
          status: "ready",
        },
      ],
      true
    );

    expect(text).toContain("USD balance");
    expect(text).toContain("$12.34 remaining");
    expect(text).not.toContain("%");
    expect(text).not.toContain("[");
  });

  it("filters windows by the provider sidebar window", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage({
            windows: [
              usageWindow(),
              usageWindow({ kind: "weekly", label: "weekly" }),
            ],
          }),
          id: "codex",
          label: "Codex",
          stale: false,
          status: "ready",
        },
      ],
      true,
      null,
      {
        codex: {
          footerWindow: "auto",
          showFooterBar: true,
          showSidebarBar: true,
          sidebarWindow: "weekly",
        },
      }
    );

    expect(text).toContain("weekly");
    expect(text).not.toContain("5h");
  });

  it("keeps sidebar provider text and percentage when its bar is hidden", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage(),
          id: "codex",
          label: "Codex",
          stale: false,
          status: "ready",
        },
      ],
      true,
      null,
      {
        codex: {
          footerWindow: "auto",
          showFooterBar: true,
          showSidebarBar: false,
          sidebarWindow: "all",
        },
      }
    );

    expect(text).toContain("Codex");
    expect(text).toContain("42% used");
    expect(text).not.toContain("[█████░░░░░░░]");
  });

  it("renders previous windows and error text when errors are visible", async () => {
    const text = await renderPanelText(
      [
        {
          id: "codex",
          label: "Codex",
          message: "provider unavailable",
          previous: usage(),
          status: "error",
        },
      ],
      true
    );

    expect(text).toContain("Codex cached");
    expect(text).toContain("5h");
    expect(text).toContain("42%");
    expect(text).toContain("provider unavailable");
  });

  it("renders previous windows without error text when errors are hidden", async () => {
    const text = await renderPanelText(
      [
        {
          id: "codex",
          label: "Codex",
          message: "provider unavailable",
          previous: usage(),
          status: "error",
        },
      ],
      false
    );

    expect(text).toContain("Codex cached");
    expect(text).toContain("5h");
    expect(text).toContain("42%");
    expect(text).not.toContain("provider unavailable");
  });

  it("hides error-only providers when errors are hidden", async () => {
    const text = await renderPanelText(
      [
        {
          id: "codex",
          label: "Codex",
          message: "provider unavailable",
          status: "error",
        },
      ],
      false
    );

    expect(text).not.toContain("Usage Limits");
    expect(text).not.toContain("Codex");
    expect(text).not.toContain("provider unavailable");
    expect(text).not.toContain("42%");
  });

  it("hides missing credential providers without previous usage", async () => {
    const text = await renderPanelText(
      [
        {
          errorKind: "missing_credentials",
          id: "synthetic",
          label: "Synthetic",
          message: "missing Synthetic key",
          status: "error",
        },
      ],
      true
    );

    expect(text).not.toContain("Usage Limits");
    expect(text).not.toContain("Synthetic");
    expect(text).not.toContain("missing Synthetic key");
  });

  it("renders tier badge when provider has tierName", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage({ tierName: "Pro" }),
          id: "codex",
          label: "Codex",
          stale: false,
          status: "ready",
        },
      ],
      true
    );

    expect(text).toContain("Codex [Pro]");
  });

  it("renders a stale tiered provider", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage({ tierName: "Pro" }),
          id: "codex",
          label: "Codex",
          stale: true,
          status: "ready",
        },
      ],
      true
    );

    expect(text).toContain("Codex [Pro] stale");
  });

  it("renders cached tier badge from previous data on error state", async () => {
    const text = await renderPanelText(
      [
        {
          id: "codex",
          label: "Codex",
          message: "provider unavailable",
          previous: usage({ tierName: "Pro" }),
          status: "error",
        },
      ],
      true
    );

    expect(text).toContain("Codex [Pro]");
  });

  it("renders updated timestamp when lastRefreshAt is provided", async () => {
    const text = await renderPanelText(
      [
        {
          data: usage(),
          id: "codex",
          label: "Codex",
          stale: false,
          status: "ready",
        },
      ],
      true,
      new Date(2026, 5, 25, 14, 32, 0, 0)
    );

    expect(text).toContain("Updated 14:32");
  });

  it("renders footer usage with legacy theme and an unknown quota", async () => {
    const legacyTheme = {
      error: color,
      success: color,
      text: color,
      textMuted: color,
      warning: color,
    };

    const setup = await testRender(
      () => (
        <BottomUsage
          showBar
          theme={legacyTheme}
          window={usageWindow({ quota: { _tag: "Unknown" } })}
        />
      ),
      { height: 4, width: 80 }
    );

    try {
      await setup.flush();

      expect(setup.captureCharFrame()).toContain("5h ?");
      expect(setup.captureCharFrame()).toContain("[░░░░░░░░]");
    } finally {
      setup.renderer.destroy();
    }
  });

  it("renders footer usage with previous structured theme tokens", async () => {
    const previousTheme = {
      text: {
        default: color,
        feedback: {
          error: { default: color },
          success: { default: color },
          warning: { default: color },
        },
        subdued: color,
      },
    };

    const setup = await testRender(
      () => (
        <BottomUsage showBar theme={previousTheme} window={usageWindow()} />
      ),
      { height: 4, width: 80 }
    );

    try {
      await setup.flush();

      expect(setup.captureCharFrame()).toContain("5h");
      expect(setup.captureCharFrame()).toContain("42%");
    } finally {
      setup.renderer.destroy();
    }
  });

  it("renders footer balances without a percentage or progress bar", async () => {
    const setup = await testRender(
      () => (
        <BottomUsage
          showBar
          theme={theme}
          window={usageWindow({
            label: "CNY balance",
            quota: balanceQuota(Result.getOrThrow(parseUsageBalance(0)), "CNY"),
            resetsAt: null,
          })}
        />
      ),
      { height: 4, width: 80 }
    );

    try {
      await setup.flush();
      const text = setup.captureCharFrame();

      expect(text).toContain("CNY balance ¥0.00 remaining");
      expect(text).not.toContain("%");
      expect(text).not.toContain("[");
    } finally {
      setup.renderer.destroy();
    }
  });

  it.each([
    { expectedColor: errorColor, usedPercent: 90 },
    { expectedColor: warningColor, usedPercent: 70 },
    { expectedColor: successColor, usedPercent: 42 },
  ])(
    "uses the matching theme color at $usedPercent%",
    async ({ usedPercent, expectedColor }) => {
      const setup = await testRender(
        () => (
          <BottomUsage
            showBar
            theme={theme}
            window={usageWindow({
              quota: percentageQuota(
                Result.getOrThrow(parseUsagePercentage(usedPercent))
              ),
            })}
          />
        ),
        { height: 2, width: 80 }
      );

      try {
        await setup.flush();

        const bar = setup
          .captureSpans()
          .lines.flatMap((line) => line.spans)
          .find((span) => span.text.startsWith("["));

        expect(bar).toBeDefined();
        expect(bar?.fg.equals(expectedColor)).toBeTruthy();
      } finally {
        setup.renderer.destroy();
      }
    }
  );
});
