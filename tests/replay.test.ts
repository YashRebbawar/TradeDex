import { describe, expect, it } from "vitest";
import { nyTimeToDate } from "@/lib/market-clock";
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

  it("says when the setup is not one it knows", () => {
    const h = historyReplay([], { ...plan, setup: "bull flag" }, 70);
    expect(h.triggered).toBe(0);
    expect(h.note).toMatch(/opening-range breakout only/);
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
