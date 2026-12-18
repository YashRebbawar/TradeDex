import { describe, expect, it } from "vitest";
import { nyTimeToDate } from "@/lib/market-clock";
import fixture from "./fixtures/setups.json";
import { findSetups } from "@/lib/desk/setups";
import { SESSION_BARS, entryBarFor, fullSessions, historyReplay, replay, verdict, verdictNotes, type Bar5, type ReplayPlan } from "@/lib/desk/replay";

const OPEN = 9 * 60 + 30;

/** January 2026 weekdays (EST), enough for the 20-session minimum. */
function days(n: number): string[] {
  const out: string[] = [];
  for (let d = new Date(Date.UTC(2026, 0, 5)); out.length < n; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** One session of 5-minute bars from a function of the slot. */
function session(date: string, bar: (i: number) => Omit<Bar5, "t">): Bar5[] {
  return Array.from({ length: SESSION_BARS }, (_, i) => ({ t: nyTimeToDate(date, OPEN + 5 * i).toISOString(), ...bar(i) }));
}

/** A gently wobbling session, different each day. */
function wobble(date: string, d: number): Bar5[] {
  return session(date, (i) => {
    const c = 100 + Math.sin(i / 7 + d) * 1.5 + (i % 3) * 0.05;
    return { o: c - 0.05, h: c + 0.3, l: c - 0.3, c };
  });
}

const plan: ReplayPlan = {
  symbol: "TEST",
  date: "2026-03-02",
  setup: "opening-range breakout",
  entry: 101.01,
  stop: 100.5,
  target: 102.03,
  entryBar: 3,
  until: "15:55",
  orMinutes: 15,
  stopRule: "range-midpoint",
};

describe("fullSessions", () => {
  it("keeps only complete sessions before the plan's day", () => {
    const [a, b, c] = days(3);
    const partial = wobble(b, 1).slice(0, 40);
    const offGrid = { ...wobble(a, 0)[0], t: nyTimeToDate(a, OPEN + 2).toISOString() };
    const s = fullSessions([...wobble(a, 0), offGrid, ...partial, ...wobble(c, 2)], c);
    expect(s.map((x) => x.date)).toEqual([a]);
    expect(s[0].bars).toHaveLength(SESSION_BARS);
  });
});

describe("replay", () => {
  const bars = days(25).flatMap((d, i) => wobble(d, i));

  it("gives the same numbers for the same input (seeded)", () => {
    const r1 = replay(bars, plan, "2026-03-02", false, 2000);
    const r2 = replay(bars, plan, "2026-03-02", false, 2000);
    expect(r1).toEqual(r2);
    if (!r1.ok) throw new Error(r1.message);
    expect(r1.pTarget + r1.pStop + r1.pNeither).toBeCloseTo(1, 3);
    expect(r1.poolSessions).toBe(25);
    expect(r1.from).toBe("09:50");
    expect(r1.until).toBe("15:55");
    expect(r1.note).toMatch(/not a prediction/);
  });

  it("refuses thin data and a stop above the entry", () => {
    const thin = replay(days(5).flatMap((d, i) => wobble(d, i)), plan, "2026-03-02");
    expect(thin.ok).toBe(false);
    if (!thin.ok) expect(thin.message).toMatch(/at least 20/);
    const bad = replay(bars, { ...plan, stop: 102 }, "2026-03-02");
    expect(bad.ok).toBe(false);
  });

  it("refuses a flat-by with nothing left after the entry", () => {
    const r = replay(bars, { ...plan, until: "09:45" }, "2026-03-02");
    expect(r.ok).toBe(false);
  });
});

describe("historyReplay", () => {
  it("replays the breakout rule on each session's own range", () => {
    // Range 100–101 for three bars, a close at 101.50, then a bar up to 104.
    const sessions = fullSessions(
      days(3).flatMap((d) =>
        session(d, (i) => (i < 3 ? { o: 100.5, h: 101, l: 100, c: 100.5 } : i === 3 ? { o: 100.9, h: 101.6, l: 100.9, c: 101.5 } : { o: 101.5, h: 104, l: 101.4, c: 103 })),
      ),
      "2026-03-02",
    );
    const h = historyReplay(sessions, plan, SESSION_BARS - 2);
    expect(h).toMatchObject({ sessions: 3, triggered: 3, target: 3, stop: 0, green: 3, avgR: 2 });
    expect(h.rule).toBe("15-minute range, stop range midpoint, target 2.00R");
  });

  it("says so when there are no daily closes for another setup", () => {
    const h = historyReplay([], { ...plan, setup: "bull flag" }, 70);
    expect(h.triggered).toBe(0);
    expect(h.rule).toBeNull();
    expect(h.note).toMatch(/No daily closes/);
  });
});

describe("history for setups other than the breakout", () => {
  // Three sessions; the prior close is 100 every day. Each session opens at 100, trades up to 102 by bar 5, then to 104.
  const dates = days(3);
  const up = (d: string) =>
    session(d, (i) => (i < 5 ? { o: 100, h: 100.4, l: 99.8, c: 100.2 } : i === 5 ? { o: 100.2, h: 101.2, l: 100.1, c: 101.1 } : { o: 101.1, h: 104, l: 101, c: 103.5 }));
  const sessions = fullSessions(dates.flatMap(up), "2026-03-02");
  const daily = [{ date: "2026-01-02", c: 100 }, ...dates.map((date) => ({ date, c: 100 })), { date: "2026-02-27", c: 100 }];
  // Entry 1% above the prior close, stop 1% below the entry, target 2R.
  const level = { ...plan, setup: "level", entry: 101, stop: 99.99, target: 103.02 };

  it("on a level, takes every session with the entry at the plan's distance from the prior close", () => {
    const h = historyReplay(sessions, level, SESSION_BARS - 2, daily);
    expect(h).toMatchObject({ sessions: 3, eligible: null, triggered: 3, target: 3, stop: 0, avgR: 2 });
    expect(h.rule).toBe("every session, entry 1.00% above the prior close watched from the open, stop 1.00% below, target 2.00R");
    expect(h.note).toBe("Only 3 past trades: an anecdote, not odds.");
  });

  it("does not fill a buy stop when the session gaps more than 0.2% past it", () => {
    const gap = fullSessions(session(dates[0], () => ({ o: 102, h: 103, l: 101.9, c: 102.5 })), "2026-03-02");
    const h = historyReplay(gap, level, SESSION_BARS - 2, daily);
    expect(h.triggered).toBe(0);
    expect(h.note).toBe("1 day gapped past the entry and did not fill.");
  });

  it("only counts days the scanner would have shown the setup on", () => {
    // Flat closes never make a 20-day breakout, so nothing qualifies.
    const flat = Array.from({ length: 40 }, (_, i) => ({ date: `2025-11-${String(i + 1).padStart(2, "0")}`, c: 100 }));
    const h = historyReplay(sessions, { ...level, setup: "20-day breakout" }, SESSION_BARS - 2, [...flat, ...daily]);
    expect(h).toMatchObject({ eligible: 0, triggered: 0 });
    expect(h.rule).toMatch(/^days after a close the scanner showed as 20-day breakout/);
  });

  it("buys a dip below the prior close as a limit", () => {
    const dip = { ...plan, setup: "level", entry: 99.9, stop: 98.9, target: 101.9 };
    const h = historyReplay(sessions, dip, SESSION_BARS - 2, daily);
    expect(h).toMatchObject({ triggered: 3, target: 3 });
  });
});

describe("verdict", () => {
  it("uses the coin-flip wording at 1R", () => {
    expect(verdict({ pTarget: 0.45, pStop: 0.45, pNeither: 0.1, avgR: 0, rAtTarget: 1 }, "15:55")).toMatch(/^Close to a coin flip/);
  });

  it("weighs the target's R against break-even", () => {
    // At 2R break-even is a third; 60% of decided replays is strongly toward the target.
    const v = verdict({ pTarget: 0.3, pStop: 0.2, pNeither: 0.5, avgR: 0.2, rAtTarget: 2 }, "15:55");
    expect(v).toMatch(/^Strongly toward the target/);
    expect(v).toMatch(/33%/);
    expect(verdictNotes({ pTarget: 0.3, pStop: 0.2, pNeither: 0.5, avgR: 0.2, rAtTarget: 2 }, "15:55")[0]).toMatch(/hit neither/);
  });

  it("says so when nothing hit either side", () => {
    expect(verdict({ pTarget: 0, pStop: 0, pNeither: 1, avgR: 0, rAtTarget: 2 }, "15:55")).toMatch(/No replay reached/);
  });
});

describe("entryBarFor", () => {
  it("waits for the range on a breakout, else takes the bar in progress", () => {
    expect(entryBarFor(nyTimeToDate("2026-03-02", OPEN + 5), "opening-range breakout", 15)).toBe(3);
    expect(entryBarFor(nyTimeToDate("2026-03-02", OPEN + 32), "opening-range breakout", 15)).toBe(6);
    expect(entryBarFor(nyTimeToDate("2026-03-02", OPEN + 1), "bull flag", 15)).toBe(0);
  });
});

describe("scanner setup rules", () => {
  it("match the worker's Python find_setups on the same closes", () => {
    for (const { c, tags } of fixture as { c: number[]; tags: string[] }[]) expect(findSetups(c)).toEqual(tags);
  });
});
