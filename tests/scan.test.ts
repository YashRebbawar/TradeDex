import { describe, expect, it } from "vitest";
import { nyTimeToDate } from "@/lib/market-clock";
import { filterHits, planLink, scanGate, staleReason } from "@/lib/scan";
import type { ScanHit, ScanRun } from "@/lib/types";

const orbHit: ScanHit = { symbol: "AMD", name: "AMD", sector: "Information Technology", setups: ["orb"], price: 150, volume: 2e6, orHigh: 149.5, orLow: 147 };
const dailyHit: ScanHit = { symbol: "XLE", name: "Energy", sector: "ETF", setups: ["breakout_20d"], price: 90, volume: 1.2e7 };
const today = "2026-03-02";

describe("staleReason", () => {
  it("marks an opening-range hit stale once it falls back or runs on", () => {
    const run = { type: "orb" as const, tradingDate: today };
    expect(staleReason(orbHit, run, today, 150.5)).toBeNull();
    expect(staleReason(orbHit, run, today, 149.4)).toBe("back inside the range");
    expect(staleReason(orbHit, run, today, 151.6)).toMatch(/^ran 1\.1% past/);
    expect(staleReason(orbHit, run, today, null)).toBeNull();
  });

  it("marks a daily hit stale after a 3% move or a day", () => {
    const run = { type: "daily" as const, tradingDate: today };
    expect(staleReason(dailyHit, run, today, 92)).toBeNull();
    expect(staleReason(dailyHit, run, today, 87)).toMatch(/moved -3\.3%/);
    expect(staleReason(dailyHit, { ...run, tradingDate: "2026-02-27" }, today, 90)).toBe("from 2026-02-27");
  });
});

describe("planLink", () => {
  it("prefills a breakout one cent over the range", () => {
    const u = new URL(planLink(orbHit, "orb"), "http://x");
    expect(u.pathname).toBe("/plan/AMD");
    expect(Object.fromEntries(u.searchParams)).toEqual({ setup: "opening-range breakout", orHigh: "149.50", orLow: "147.00", entry: "149.51", entryType: "stop_limit" });
  });

  it("maps daily setups to the Planner's", () => {
    expect(planLink(dailyHit, "daily")).toBe("/plan/XLE?setup=20-day+breakout&entryType=limit");
  });
});

describe("filterHits", () => {
  it("applies price, volume, sector, setup and watchlist filters", () => {
    const all = [orbHit, dailyHit];
    const f = { minPrice: null, minVolume: null, sector: "", watchOnly: false, setup: "" };
    expect(filterHits(all, f, new Set())).toHaveLength(2);
    expect(filterHits(all, { ...f, minPrice: 100 }, new Set())).toEqual([orbHit]);
    expect(filterHits(all, { ...f, minVolume: 5e6 }, new Set())).toEqual([dailyHit]);
    expect(filterHits(all, { ...f, sector: "ETF" }, new Set())).toEqual([dailyHit]);
    expect(filterHits(all, { ...f, watchOnly: true }, new Set(["AMD"]))).toEqual([orbHit]);
    expect(filterHits(all, { ...f, setup: "orb" }, new Set())).toEqual([orbHit]);
  });
});

describe("scanGate", () => {
  const run = (date: string, cutoffMin: number, finishMin: number, scanned: number): ScanRun => ({
    id: `${date}-${cutoffMin}`,
    type: "orb",
    tradingDate: date,
    asOf: nyTimeToDate(date, cutoffMin).toISOString(),
    startedAt: null,
    finishedAt: nyTimeToDate(date, finishMin).toISOString(),
    requested: 244,
    scanned,
    usable: scanned,
    failed: 0,
    cutoff: null,
    hits: [],
    note: null,
  });

  it("counts only the first opening-range scan of each day", () => {
    const g = scanGate([run(today, 9 * 60 + 55, 9 * 60 + 55, 241), run(today, 9 * 60 + 50, 9 * 60 + 56, 241)]);
    expect(g.days).toEqual([{ date: today, scanned: 241, finished: "09:56", met: false }]);
    expect(g.pass).toBe(false);
  });

  it("passes on a day with 200 names done by 9:55", () => {
    const g = scanGate([run("2026-02-27", 590, 591, 150), run(today, 590, 594, 241)]);
    expect(g.days.map((d) => d.met)).toEqual([true, false]);
    expect(g.pass).toBe(true);
  });
});
