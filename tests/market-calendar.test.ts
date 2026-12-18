import { afterEach, describe, expect, it } from "vitest";
import { closeMinutes, isTradingDay, marketClock, setMarketCalendar } from "@/lib/market-clock";
import { calendarFromDays } from "@/lib/market/calendar";

// A slice of Alpaca's /v2/calendar: Christmas Eve closes early, Christmas Day is missing.
const days = [
  { date: "2026-12-21", close: "16:00" },
  { date: "2026-12-22", close: "16:00" },
  { date: "2026-12-23", close: "16:00" },
  { date: "2026-12-24", close: "13:00" },
  { date: "2026-12-28", close: "16:00" },
];

afterEach(() => setMarketCalendar(null));

describe("market calendar from Alpaca", () => {
  it("finds holidays and early closes between the dates it covers", () => {
    expect(calendarFromDays("2026-12-21", "2026-12-28", days)).toEqual({
      start: "2026-12-21",
      end: "2026-12-28",
      holidays: ["2026-12-25"],
      earlyCloses: ["2026-12-24"],
    });
  });

  it("overrides the fixed lists for the dates it covers, and only those", () => {
    // Say the exchange added a closure on 22 Dec that the fixed list does not know.
    setMarketCalendar(calendarFromDays("2026-12-21", "2026-12-28", days.filter((d) => d.date !== "2026-12-22")));
    expect(isTradingDay("2026-12-22")).toBe(false);
    expect(isTradingDay("2026-12-25")).toBe(false);
    expect(closeMinutes("2026-12-24")).toBe(13 * 60);
    // 2027-01-01 is outside it: the fixed list still says closed.
    expect(isTradingDay("2027-01-01")).toBe(false);
    const c = marketClock(new Date("2026-12-21T22:00:00Z"));
    expect(c.nextOpen.toISOString()).toBe("2026-12-23T14:30:00.000Z");
  });

  it("goes back to the fixed lists when cleared", () => {
    setMarketCalendar(calendarFromDays("2026-12-21", "2026-12-28", []));
    expect(isTradingDay("2026-12-21")).toBe(false);
    setMarketCalendar(null);
    expect(isTradingDay("2026-12-21")).toBe(true);
  });
});
