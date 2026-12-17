import { describe, expect, it } from "vitest";
import { isTradingDay, marketClock, nyClockTime, nyTimeToDate } from "@/lib/market-clock";

describe("market clock", () => {
  it("converts New York wall time in winter and summer", () => {
    expect(nyTimeToDate("2026-12-17", 9 * 60 + 30).toISOString()).toBe("2026-12-17T14:30:00.000Z");
    expect(nyTimeToDate("2026-07-15", 9 * 60 + 30).toISOString()).toBe("2026-07-15T13:30:00.000Z");
  });
  it("is open mid-session and gives today's close", () => {
    const c = marketClock(new Date("2026-12-17T15:00:00Z"));
    expect(c.open).toBe(true);
    expect(c.nextClose.toISOString()).toBe("2026-12-17T21:00:00.000Z");
    expect(c.nextOpen.toISOString()).toBe("2026-12-18T14:30:00.000Z");
  });
  it("skips the weekend and holidays to the next open", () => {
    // Thursday 24 Dec 2026 after the 13:00 early close; 25 Dec is a holiday.
    const c = marketClock(new Date("2026-12-24T19:00:00Z"));
    expect(c.open).toBe(false);
    expect(c.earlyClose).toBe(true);
    expect(c.nextOpen.toISOString()).toBe("2026-12-28T14:30:00.000Z");
  });
  it("is closed before the bell on a trading day", () => {
    const c = marketClock(new Date("2026-12-17T13:00:00Z"));
    expect(c.open).toBe(false);
    expect(c.nextOpen.toISOString()).toBe("2026-12-17T14:30:00.000Z");
  });
  it("knows weekends and holidays", () => {
    expect(isTradingDay("2026-12-19")).toBe(false);
    expect(isTradingDay("2026-11-26")).toBe(false);
    expect(isTradingDay("2026-12-17")).toBe(true);
  });
  it("places flat-by on the New York trading day, even after midnight IST", () => {
    // 01:00 IST on 18 Dec is still 17 Dec in New York.
    expect(nyClockTime(new Date("2026-12-17T19:30:00Z"), "15:50").toISOString()).toBe("2026-12-17T20:50:00.000Z");
  });
});
