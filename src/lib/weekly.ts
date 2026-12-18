// Phase 4 review: rule-break tracking, replay odds against real outcomes, the
// weekly report and the live gate. Pure functions over plain trade rows.
//
// The worker builds the same weekly report in Python for the Saturday email
// (worker/desk_worker/report.py). Both are checked against one fixture,
// tests/fixtures/weekly.json, so the email and the app cannot disagree.

import type { Trade } from "./types";

/** The fields of a trade the review needs; a Trade has all of them. */
export type ReviewTrade = Pick<
  Trade,
  "id" | "planId" | "symbol" | "setup" | "date" | "enteredAt" | "exitedAt" | "exitReason" | "resultUsd" | "resultR" | "ruleBreaks" | "paper" | "reviewedAt"
>;

/** The replay odds saved with a plan, as far as the review needs them. */
export type ReplayOdds = { pTarget: number; pStop: number; pNeither: number; avgR: number };

/** JS Math.round on cents; the Python side uses floor(x + 0.5) to match it. */
const r2 = (x: number) => Math.round(x * 100) / 100;
const r4 = (x: number) => Math.round(x * 10000) / 10000;

const closed = (t: ReviewTrade) => t.exitedAt !== null;
const byEntry = (a: ReviewTrade, b: ReviewTrade) => a.enteredAt.localeCompare(b.enteredAt) || a.id.localeCompare(b.id);

// ---------------------------------------------------------------- rule breaks

export type BreakGroup = "no-stop" | "limits" | "late-exit" | "other";

export const BREAK_GROUPS: Record<BreakGroup, string> = {
  "no-stop": "Trades without a stop",
  limits: "Limits overridden",
  "late-exit": "Late exits",
  other: "Other",
};

/** The worker's rule-break wording, by kind. Order matters: the first match wins. */
const KINDS: { kind: string; label: string; group: BreakGroup; test: RegExp }[] = [
  { kind: "no-stop", label: "No stop set", group: "no-stop", test: /^No stop set/ },
  { kind: "unapproved", label: "Entry without an approved ticket", group: "limits", test: /^Entry without an approved ticket/ },
  { kind: "max-loss", label: "Risked more than the max loss per trade", group: "limits", test: /^Risked \$/ },
  { kind: "entry-window", label: "Entered outside the entry window", group: "limits", test: /^Entered outside the entry window/ },
  { kind: "trades-per-day", label: "Over the trades-per-day limit", group: "limits", test: /^Trade \d+ of the day/ },
  { kind: "past-flat-by", label: "Held past the flat-by time", group: "late-exit", test: /^Held past the flat-by time/ },
  { kind: "overnight", label: "Held overnight", group: "late-exit", test: /^Held overnight/ },
  { kind: "below-stop", label: "Exit below the stop", group: "late-exit", test: /^Exit below the stop/ },
];

export function breakKind(reason: string): { kind: string; label: string; group: BreakGroup } {
  const k = KINDS.find((x) => x.test.test(reason));
  return k ? { kind: k.kind, label: k.label, group: k.group } : { kind: "other", label: reason, group: "other" };
}

export type BreakRow = {
  kind: string;
  label: string;
  group: BreakGroup;
  count: number;
  /** Sum of R of the trades with this break that have a result in R. */
  totalR: number;
  last: string;
  /** Count per week, oldest first, for the weeks asked for. */
  perWeek: number[];
};

/** Every rule break by kind, with its cost in R and a weekly count for `weeks` (Mondays, oldest first). */
export function breakTracking(trades: ReviewTrade[], weeks: string[] = []): BreakRow[] {
  const rows = new Map<string, BreakRow>();
  for (const t of [...trades].sort(byEntry)) {
    const kinds = new Map(t.ruleBreaks.map((r) => [breakKind(r).kind === "other" ? r : breakKind(r).kind, breakKind(r)]));
    for (const [key, k] of kinds) {
      const row = rows.get(key) ?? { ...k, count: 0, totalR: 0, last: t.date, perWeek: weeks.map(() => 0) };
      row.count++;
      row.totalR = r2(row.totalR + (t.resultR ?? 0));
      if (t.date > row.last) row.last = t.date;
      const w = weeks.indexOf(weekStartOf(t.date));
      if (w >= 0) row.perWeek[w]++;
      rows.set(key, row);
    }
  }
  const order = Object.keys(BREAK_GROUPS);
  return [...rows.values()].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || b.count - a.count || a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------- replay vs real

export type ReplayCheck = {
  trades: number;
  expectedTarget: number;
  actualTarget: number;
  expectedStop: number;
  actualStop: number;
  expectedNeither: number;
  actualNeither: number;
  predictedAvgR: number | null;
  actualAvgR: number | null;
  /** Mean squared error of the target-first odds against what happened (0 is perfect, 0.25 is a coin guess). */
  brier: number | null;
  rows: { id: string; symbol: string; date: string; pTarget: number; pStop: number; outcome: "target" | "stop" | "neither"; r: number }[];
};

/** What the replay said against what happened, for closed trades whose plan carried replay odds. Flat-by and manual exits count as neither. */
export function replayVsReal(trades: ReviewTrade[], replays: Record<string, ReplayOdds>): ReplayCheck {
  const rows = [...trades]
    .sort(byEntry)
    .filter((t) => closed(t) && t.resultR !== null && t.planId && replays[t.planId])
    .map((t) => {
      const o = replays[t.planId as string];
      const outcome: "target" | "stop" | "neither" = t.exitReason === "target" ? "target" : t.exitReason === "stop" ? "stop" : "neither";
      return { id: t.id, symbol: t.symbol, date: t.date, pTarget: o.pTarget, pStop: o.pStop, pNeither: o.pNeither, avgR: o.avgR, outcome, r: t.resultR as number };
    });
  const n = rows.length;
  const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((a, x) => a + f(x), 0);
  return {
    trades: n,
    expectedTarget: r2(sum((x) => x.pTarget)),
    actualTarget: rows.filter((x) => x.outcome === "target").length,
    expectedStop: r2(sum((x) => x.pStop)),
    actualStop: rows.filter((x) => x.outcome === "stop").length,
    expectedNeither: r2(sum((x) => x.pNeither)),
    actualNeither: rows.filter((x) => x.outcome === "neither").length,
    predictedAvgR: n ? r2(sum((x) => x.avgR) / n) : null,
    actualAvgR: n ? r2(sum((x) => x.r) / n) : null,
    brier: n ? r4(sum((x) => (x.pTarget - (x.outcome === "target" ? 1 : 0)) ** 2) / n) : null,
    rows: rows.map(({ id, symbol, date, pTarget, pStop, outcome, r }) => ({ id, symbol, date, pTarget, pStop, outcome, r })),
  };
}

// ---------------------------------------------------------------- the live gate

export const GATE_REVIEWED = 40;
/** Typed on the Settings page to switch from paper to live. */
export const LIVE_PHRASE = "GO LIVE";
export const GATE_DAYS = 30;

export type LiveGate = {
  /** Closed paper trades with a result in R. */
  closed: number;
  reviewed: number;
  /** Average R of all closed paper trades with a stop, reviewed or not. */
  avgR: number | null;
  firstExit: string | null;
  monthOk: boolean;
  passed: boolean;
};

/** Live unlocks at 40 reviewed paper trades, an average above 0R over all of them, and a month of paper results. The database trigger checks the same. */
export function liveGate(trades: ReviewTrade[], now: Date): LiveGate {
  const paper = trades.filter((t) => t.paper && closed(t) && t.resultR !== null);
  const mean = paper.length ? paper.reduce((a, t) => a + (t.resultR as number), 0) / paper.length : null;
  const firstExit = paper.reduce<string | null>((m, t) => (m === null || (t.exitedAt as string) < m ? (t.exitedAt as string) : m), null);
  const monthOk = firstExit !== null && new Date(firstExit).getTime() <= now.getTime() - GATE_DAYS * 86400_000;
  const reviewed = paper.filter((t) => t.reviewedAt !== null).length;
  return {
    closed: paper.length,
    reviewed,
    avgR: mean === null ? null : r2(mean),
    firstExit,
    monthOk,
    passed: reviewed >= GATE_REVIEWED && mean !== null && mean > 0 && monthOk,
  };
}

// ---------------------------------------------------------------- weeks

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** The Monday of a New York trading date's week. */
export function weekStartOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sunday
  return addDays(date, -((dow + 6) % 7));
}

/** `n` Mondays ending with the week of `date`, oldest first. */
export function lastWeeks(date: string, n: number): string[] {
  const end = weekStartOf(date);
  return Array.from({ length: n }, (_, i) => addDays(end, -7 * (n - 1 - i)));
}

export const shiftWeek = (monday: string, weeks: number) => addDays(monday, 7 * weeks);

// ---------------------------------------------------------------- the weekly report

export type ModeSummary = {
  mode: "paper" | "live";
  trades: number;
  measured: number;
  wins: number;
  losses: number;
  winRate: number | null;
  avgR: number | null;
  totalR: number;
  totalUsd: number;
  best: { symbol: string; date: string; r: number } | null;
  worst: { symbol: string; date: string; r: number } | null;
  bySetup: { setup: string; trades: number; avgR: number | null; totalR: number }[];
};

export type WeeklyReport = {
  weekStart: string;
  weekEnd: string;
  modes: ModeSummary[];
  ruleBreaks: { kind: string; label: string; count: number }[];
  tradesWithBreaks: number;
  replay: Omit<ReplayCheck, "rows">;
  reviewed: { thisWeek: number; unreviewed: number };
  gate: LiveGate;
};

function modeSummary(mode: "paper" | "live", ts: ReviewTrade[]): ModeSummary {
  const measured = ts.filter((t) => t.resultR !== null);
  const rs = measured.map((t) => t.resultR as number);
  const total = rs.reduce((a, b) => a + b, 0);
  const pick = (better: (a: number, b: number) => boolean) =>
    measured.reduce<ReviewTrade | null>((m, t) => (m === null || better(t.resultR as number, m.resultR as number) ? t : m), null);
  const best = pick((a, b) => a > b);
  const worst = pick((a, b) => a < b);
  const setups = [...new Set(ts.map((t) => t.setup))].sort();
  return {
    mode,
    trades: ts.length,
    measured: measured.length,
    wins: ts.filter((t) => (t.resultUsd ?? 0) > 0).length,
    losses: ts.filter((t) => (t.resultUsd ?? 0) < 0).length,
    winRate: ts.length ? r4(ts.filter((t) => (t.resultUsd ?? 0) > 0).length / ts.length) : null,
    avgR: rs.length ? r2(total / rs.length) : null,
    totalR: r2(total),
    totalUsd: r2(ts.reduce((a, t) => a + (t.resultUsd ?? 0), 0)),
    best: best ? { symbol: best.symbol, date: best.date, r: best.resultR as number } : null,
    worst: worst ? { symbol: worst.symbol, date: worst.date, r: worst.resultR as number } : null,
    bySetup: setups.map((setup) => {
      const s = ts.filter((t) => t.setup === setup);
      const sr = s.map((t) => t.resultR).filter((r): r is number => r !== null);
      const st = sr.reduce((a, b) => a + b, 0);
      return { setup, trades: s.length, avgR: sr.length ? r2(st / sr.length) : null, totalR: r2(st) };
    }),
  };
}

/** The report for the week starting `monday` (trades entered Monday to Friday, New York dates), as of `asOf`. */
export function weeklyReport(trades: ReviewTrade[], replays: Record<string, ReplayOdds>, monday: string, asOf: Date): WeeklyReport {
  const weekEnd = addDays(monday, 4);
  const week = [...trades].sort(byEntry).filter((t) => t.date >= monday && t.date <= weekEnd && closed(t));
  const modes = (["paper", "live"] as const)
    .map((m) => modeSummary(m, week.filter((t) => t.paper === (m === "paper"))))
    .filter((s) => s.mode === "paper" || s.trades > 0);
  const breaks = breakTracking(week).map(({ kind, label, count }) => ({ kind, label, count }));
  const check = replayVsReal(week, replays);
  const replay: Omit<ReplayCheck, "rows"> = {
    trades: check.trades,
    expectedTarget: check.expectedTarget,
    actualTarget: check.actualTarget,
    expectedStop: check.expectedStop,
    actualStop: check.actualStop,
    expectedNeither: check.expectedNeither,
    actualNeither: check.actualNeither,
    predictedAvgR: check.predictedAvgR,
    actualAvgR: check.actualAvgR,
    brier: check.brier,
  };
  return {
    weekStart: monday,
    weekEnd,
    modes,
    ruleBreaks: breaks,
    tradesWithBreaks: week.filter((t) => t.ruleBreaks.length > 0).length,
    replay,
    reviewed: { thisWeek: week.filter((t) => t.reviewedAt !== null).length, unreviewed: week.filter((t) => t.reviewedAt === null).length },
    gate: liveGate(trades.filter((t) => t.exitedAt === null || new Date(t.exitedAt) <= asOf), asOf),
  };
}
