import { describe, expect, it } from "vitest";
import type { Trade } from "@/lib/types";
import { equityCurve, limitsUsed, liveGate, maxDrawdown, statsBySetup } from "@/lib/review";
import { DEFAULT_SETTINGS, demoDesk, tradingDaysBack } from "@/lib/data/demo";
import { filterTrades, toCsv } from "@/lib/journal";

function trade(p: Partial<Trade>): Trade {
  return {
    id: "t", planId: "p", symbol: "X", setup: "bull flag", date: "2026-12-17", qty: 10,
    plannedEntry: 10, stop: 9, target: 12, flatBy: "15:50", entryPrice: 10, enteredAt: "2026-12-17T15:00:00Z",
    exitPrice: 12, exitedAt: "2026-12-17T16:00:00Z", exitReason: "target", resultUsd: 20, resultR: 2,
    rulesFollowed: true, ruleBreaks: [], lastPrice: 12, lastPriceAt: null, notes: "", mood: null, screenshotUrl: null, paper: true,
    ...p,
  };
}

describe("review", () => {
  const trades = [
    trade({ id: "a", resultR: 2, resultUsd: 20, exitedAt: "2026-12-01T16:00:00Z" }),
    trade({ id: "b", resultR: -1, resultUsd: -10, exitedAt: "2026-12-02T16:00:00Z" }),
    trade({ id: "c", resultR: -1, resultUsd: -10, exitedAt: "2026-12-03T16:00:00Z" }),
    trade({ id: "d", setup: "unplanned", stop: null, resultR: null, resultUsd: -5, exitedAt: "2026-12-04T16:00:00Z" }),
    trade({ id: "e", exitPrice: null, exitedAt: null, resultR: null, resultUsd: null }),
  ];
  it("summarises per setup and leaves trades without a stop out of R", () => {
    const [flag, unplanned] = statsBySetup(trades);
    expect(flag).toMatchObject({ setup: "bull flag", trades: 3, winRate: 1 / 3, avgR: 0, totalR: 0, bestR: 2, worstR: -1 });
    expect(unplanned).toMatchObject({ trades: 1, measured: 0, avgR: null, totalUsd: -5 });
  });
  it("draws the equity curve and drawdown", () => {
    const curve = equityCurve(trades);
    expect(curve.map((p) => p.cumR)).toEqual([2, 1, 0]);
    expect(maxDrawdown(curve)).toBe(-2);
  });
  it("counts today's risk as losses taken plus open risk at the stop", () => {
    const l = limitsUsed(
      [trade({ id: "x", resultUsd: -10, resultR: -1 }), trade({ id: "y", exitPrice: null, resultUsd: null, resultR: null })],
      DEFAULT_SETTINGS,
      "2026-12-17",
    );
    expect(l).toMatchObject({ tradesUsed: 2, riskUsed: 20, realisedUsd: -10, realisedR: -1 });
  });
  it("keeps live locked under 40 paper trades", () => {
    expect(liveGate(trades).passed).toBe(false);
  });
});

describe("demo data and journal", () => {
  it("puts the IBIT example as today's open trade", () => {
    const desk = demoDesk(new Date("2026-12-17T16:00:00Z"));
    const ibit = desk.trades.find((t) => t.id === "demo-ibit")!;
    expect(ibit).toMatchObject({ date: "2026-12-17", qty: 145, entryPrice: 25.74, stop: 25.57, target: 26.11, exitPrice: null });
  });
  it("counts trading days back over weekends", () => {
    expect(tradingDaysBack("2026-12-19", 0)).toBe("2026-12-18");
    expect(tradingDaysBack("2026-12-21", 1)).toBe("2026-12-18");
  });
  it("filters and escapes CSV cells", () => {
    const t = [trade({ id: "a", symbol: "IBIT", notes: '=HYPERLINK("x"), "quoted"' }), trade({ id: "b", symbol: "SPY" })];
    const shown = filterTrades(t, { symbol: "IBIT" });
    const csv = toCsv(shown);
    expect(csv.split("\r\n")).toHaveLength(3);
    expect(csv).toContain(`"'=HYPERLINK(""x""), ""quoted"""`);
  });
});
