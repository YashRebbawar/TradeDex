import { describe, expect, it } from "vitest";
import { btcByFrame, btcPatterns, isBtcTimeframe, liveResult } from "@/lib/btc";
import { mt5Result } from "@/lib/gold-mt5";

const rows = [
  { pattern: "False breakout", pnlUsd: -2.4, timeframe: "5min" as const },
  { pattern: "False breakout", pnlUsd: -2, timeframe: "5min" as const },
  { pattern: "Breakout worked", pnlUsd: 9, timeframe: "1h" as const },
  { pattern: null, pnlUsd: null, timeframe: "1h" as const },
];

describe("Bitcoin results", () => {
  it("counts patterns and leaves open signals out", () => {
    expect(btcPatterns(rows)).toEqual([{ title: "False breakout", n: 2, pnl: -4.4 }, { title: "Breakout worked", n: 1, pnl: 9 }]);
  });
  it("adds up each timeframe", () => {
    expect(btcByFrame(rows).find((f) => f.timeframe === "1h")).toEqual({ timeframe: "1h", n: 1, won: 1, pnl: 9 });
  });
  it("works out an open signal's live result for both sides", () => {
    const s = { entry: 50000, risk: 400, spread: 10 };
    expect(liveResult({ ...s, side: "buy" }, 50600)).toEqual({ r: 1.5, usd: 5.9 });
    expect(liveResult({ ...s, side: "sell" }, 50400).r).toBe(-1);
  });
  it("accepts only its own timeframes", () => {
    expect(isBtcTimeframe("4h")).toBe(true);
    expect(isBtcTimeframe("1day")).toBe(false);
  });
  it("waits for a 4-hour candle to close before calling a signal missed", () => {
    const s = { id: "a", candleAt: "2026-12-25T08:00:00Z", timeframe: "4h" as const };
    const other = [{ signalId: "b", createdAt: "2026-12-24T00:00:00Z" }] as never;
    expect(mt5Result(s, other, new Date("2026-12-25T12:01:00Z"))?.text).toContain("yet");
  });
});
