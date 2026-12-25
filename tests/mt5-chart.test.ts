import { describe, expect, it } from "vitest";
import type { Mt5Trade } from "@/lib/data/gold";
import { barAt, fitLevels, toBars } from "@/lib/mt5-candles";
import { mt5Result, splitSignals } from "@/lib/gold-mt5";
import { chartTrades } from "@/lib/mt5-trades";

describe("MT5 chart", () => {
  it("moves a broker clock that is ahead back to UTC, and leaves a quiet market alone", () => {
    const rows = [[7200, 1, 2, 0, 1]];
    expect(toBars(rows, 10_000 + 7200, 10_000)[0].time).toBe(0);
    expect(toBars(rows, 10_000 - 50_000, 10_000)[0].time).toBe(7200);
  });
  it("finds the candle a trade happened in, also across a gap", () => {
    const bars = [{ time: 0 }, { time: 300 }, { time: 3000 }];
    expect([barAt(bars, -1), barAt(bars, 299), barAt(bars, 300), barAt(bars, 2000), barAt(bars, 9999)]).toEqual([null, 0, 300, 300, 3000]);
  });
  it("takes in near levels but not one that would flatten the candles", () => {
    expect(fitLevels({ minValue: 100, maxValue: 110 }, [150, 95, 112])).toEqual({ minValue: 95, maxValue: 112 });
  });
  it("shows only placed trades, open ones first", () => {
    const t = (id: string, status: string, openedAt: string | null) => ({ id, status, openedAt, side: "buy", entry: openedAt ? 1 : null, closedAt: null, timeframe: "1h" }) as Mt5Trade;
    const got = chartTrades([t("a", "closed", "2026-12-25T10:00:00Z"), t("b", "skipped", null), t("c", "open", "2026-12-25T09:00:00Z"), t("d", "closed", "2026-12-25T11:00:00Z")]);
    expect(got.map((x) => x.id)).toEqual(["c", "d", "a"]);
  });
});

describe("signals beside their MT5 trade", () => {
  it("puts a signal under ongoing while its trade is open, under new until it has one", () => {
    const trades = [["a", "open"], ["b", "skipped"], ["c", "closed"], ["d", "open"]].map(([signalId, status]) => ({ signalId, status }) as Mt5Trade);
    const got = splitSignals([["a", "open"], ["b", "open"], ["c", "open"], ["d", "tp3"], ["e", "open"], ["f", "stop"]].map(([id, outcome]) => ({ id, outcome, candleAt: "2026-12-25T09:00:00Z", timeframe: "1h" as const })), trades);
    expect(got.ongoing.map((x) => x.s.id)).toEqual(["a", "d"]);
    expect(got.fresh.map((s) => s.id)).toEqual(["b", "e"]);
    expect(got.finished.map((s) => s.id)).toEqual(["c"]);
  });
});

describe("a member who has just connected MT5", () => {
  const since = "2026-12-25T12:46:00Z";
  const now = new Date("2026-12-25T14:20:00Z");
  const sig = (id: string, candleAt: string) => ({ id, outcome: "open", candleAt, timeframe: "1h" as const });
  it("keeps signals from before then out of the new ones and says why they were not traded", () => {
    const [old, fresh] = [sig("old", "2026-12-25T09:00:00Z"), sig("new", "2026-12-25T13:00:00Z")];
    const got = splitSignals([fresh, old], [], since);
    expect([got.fresh, got.earlier]).toEqual([[fresh], [old]]);
    expect(mt5Result(old, [], now, since)?.text).toContain("before you connected");
    expect(mt5Result(fresh, [], now, since)?.text).toContain("Automatic trading was off");
  });
});
