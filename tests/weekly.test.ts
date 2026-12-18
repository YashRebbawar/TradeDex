import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { breakKind, breakTracking, lastWeeks, liveGate, replayVsReal, weekStartOf, weeklyReport, type ReviewTrade } from "@/lib/weekly";

const FIXTURE = path.join(import.meta.dirname, "fixtures", "weekly.json");
const fx = JSON.parse(readFileSync(FIXTURE, "utf8"));
const trades: ReviewTrade[] = fx.trades;

describe("weekly report", () => {
  // The worker's Python report must give the same JSON (worker/tests/test_report.py).
  it("matches the shared fixture", () => {
    const report = weeklyReport(trades, fx.replays, fx.monday, new Date(fx.asOf));
    if (process.env.UPDATE_FIXTURE) writeFileSync(FIXTURE, JSON.stringify({ ...fx, expected: report }, null, 2) + "\n");
    expect(report).toEqual(fx.expected);
  });

  it("keeps paper and live apart and leaves out open trades and other weeks", () => {
    const r = weeklyReport(trades, fx.replays, fx.monday, new Date(fx.asOf));
    expect(r.modes.map((m) => [m.mode, m.trades])).toEqual([["paper", 5], ["live", 1]]);
    expect(r.weekEnd).toBe("2026-12-11");
  });
});

describe("rule breaks", () => {
  it("sorts the worker's wording into the plan's groups", () => {
    expect(breakKind("No stop set").group).toBe("no-stop");
    expect(breakKind("Risked $61.00 at the stop, over the $50.00 limit").kind).toBe("max-loss");
    expect(breakKind("Trade 4 of the day, over the limit of 3").group).toBe("limits");
    expect(breakKind("Held overnight").group).toBe("late-exit");
    expect(breakKind("Something new").group).toBe("other");
  });

  it("counts each kind, its cost in R and a weekly trend", () => {
    const rows = breakTracking(trades, lastWeeks("2026-12-11", 2));
    const late = rows.find((r) => r.kind === "below-stop")!;
    expect(late).toMatchObject({ count: 1, totalR: -1.2, perWeek: [0, 1] });
    expect(rows[0].group).toBe("no-stop");
  });
});

describe("replay vs real", () => {
  it("compares the odds with what happened", () => {
    const c = replayVsReal(trades, fx.replays);
    expect(c).toMatchObject({ trades: 4, expectedTarget: 1.53, actualTarget: 2, actualStop: 1, actualNeither: 1 });
    expect(c.rows.map((r) => r.outcome)).toEqual(["target", "stop", "neither", "target"]);
  });
});

describe("live gate", () => {
  const many = (n: number, r: number, reviewed: boolean, start = "2026-10-01"): ReviewTrade[] =>
    Array.from({ length: n }, (_, i) => ({
      ...trades[0],
      id: `g${i}`,
      date: start,
      exitedAt: `${start}T16:00:00Z`,
      resultR: r,
      reviewedAt: reviewed ? `${start}T20:00:00Z` : null,
    }));
  const now = new Date("2026-12-18T12:00:00Z");

  it("needs 40 reviewed, an average above 0R and a month", () => {
    expect(liveGate(many(40, 0.1, true), now).passed).toBe(true);
    expect(liveGate(many(39, 0.1, true), now).passed).toBe(false);
    expect(liveGate([...many(40, 0.1, true), ...many(10, -1, false)], now)).toMatchObject({ reviewed: 40, closed: 50, passed: false });
    expect(liveGate(many(40, 0.1, true, "2026-12-01"), now)).toMatchObject({ monthOk: false, passed: false });
  });

  it("does not count live trades", () => {
    expect(liveGate(many(40, 0.1, true).map((t) => ({ ...t, paper: false })), now).closed).toBe(0);
  });
});

describe("weeks", () => {
  it("finds Mondays", () => {
    expect(weekStartOf("2026-12-18")).toBe("2026-12-14");
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14");
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14");
    expect(lastWeeks("2026-12-18", 3)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
  });
});
