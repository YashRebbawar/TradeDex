import { describe, expect, it } from "vitest";
import type { Mt5Trade } from "@/lib/data/gold";
import { barAt, toBars } from "@/lib/mt5-candles";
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
  it("shows only placed trades, open ones first", () => {
    const t = (id: string, status: string, openedAt: string | null) => ({ id, status, openedAt, side: "buy", entry: openedAt ? 1 : null, closedAt: null, timeframe: "1h" }) as Mt5Trade;
    const got = chartTrades([t("a", "closed", "2026-12-25T10:00:00Z"), t("b", "skipped", null), t("c", "open", "2026-12-25T09:00:00Z"), t("d", "closed", "2026-12-25T11:00:00Z")]);
    expect(got.map((x) => x.id)).toEqual(["c", "d", "a"]);
  });
});
