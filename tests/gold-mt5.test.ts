import { describe, expect, it } from "vitest";
import type { Mt5Trade } from "@/lib/data/gold";
import { mt5Result } from "@/lib/gold-mt5";

const now = new Date("2026-12-24T16:00:00Z");
const row = (o: Partial<Mt5Trade>) => ({ signalId: "a", status: "closed", createdAt: "2026-12-24T13:16:00Z", note: "", entry: 3640, profit: null, ...o }) as Mt5Trade;
const sig = (id: string, candleAt: string) => ({ id, candleAt, timeframe: "5min" as const });

describe("what MT5 did with a signal", () => {
  it("gives the reason a signal was not traded", () => {
    const r = mt5Result(sig("a", "2026-12-24T15:45:00Z"), [row({ status: "skipped", note: "Spread was $0.95, above the $0.80 limit." })], now);
    expect(r).toEqual({ traded: false, text: "Spread was $0.95, above the $0.80 limit." });
  });
  it("gives the result of a trade", () => {
    expect(mt5Result(sig("a", "2026-12-24T14:10:00Z"), [row({ profit: -6.56 })], now)).toEqual({ traded: true, text: "Lost $6.56" });
  });
  it("explains a signal with no record, but not one from before MT5 was set up", () => {
    const trades = [row({ signalId: "other" })];
    expect(mt5Result(sig("b", "2026-12-24T14:10:00Z"), trades, now)?.text).toContain("Automatic trading was off");
    expect(mt5Result(sig("b", "2026-12-24T15:52:00Z"), trades, now)?.text).toContain("yet");
    expect(mt5Result(sig("b", "2026-12-18T20:25:00Z"), trades, now)).toBeNull();
    expect(mt5Result(sig("b", "2026-12-18T20:25:00Z"), [], now)).toBeNull();
  });
});
