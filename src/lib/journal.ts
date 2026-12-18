import type { Trade } from "./types";
import { isClosed } from "./review";
import { round2 } from "./r";

export type JournalFilter = {
  setup?: string;
  symbol?: string;
  outcome?: "win" | "loss" | "open" | "";
  from?: string;
  to?: string;
  /** Closed trades you have (yes) or have not (no) reviewed. */
  reviewed?: "yes" | "no" | "";
};

export function readFilter(sp: Record<string, string | string[] | undefined>): JournalFilter {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  };
  const outcome = one("outcome");
  const reviewed = one("reviewed");
  return {
    setup: one("setup"),
    symbol: one("symbol")?.toUpperCase(),
    outcome: outcome === "win" || outcome === "loss" || outcome === "open" ? outcome : "",
    from: one("from"),
    to: one("to"),
    reviewed: reviewed === "yes" || reviewed === "no" ? reviewed : "",
  };
}

export function filterTrades(trades: Trade[], f: JournalFilter): Trade[] {
  return trades.filter((t) => {
    if (f.setup && t.setup !== f.setup) return false;
    if (f.symbol && t.symbol !== f.symbol) return false;
    if (f.from && t.date < f.from) return false;
    if (f.to && t.date > f.to) return false;
    if (f.outcome === "open" && isClosed(t)) return false;
    if (f.outcome === "win" && !(isClosed(t) && (t.resultUsd ?? 0) > 0)) return false;
    if (f.outcome === "loss" && !(isClosed(t) && (t.resultUsd ?? 0) <= 0)) return false;
    if (f.reviewed === "yes" && t.reviewedAt === null) return false;
    if (f.reviewed === "no" && !(isClosed(t) && t.reviewedAt === null)) return false;
    return true;
  });
}

/** Slippage in $ per share; positive means it cost money against the plan. */
export function entrySlippage(t: Trade): number | null {
  return t.plannedEntry === null ? null : round2(t.entryPrice - t.plannedEntry);
}

export function exitSlippage(t: Trade): number | null {
  if (t.exitPrice === null) return null;
  const planned = t.exitReason === "stop" ? t.stop : t.exitReason === "target" ? t.target : null;
  return planned === null ? null : round2(planned - t.exitPrice);
}

const CSV_COLUMNS: [string, (t: Trade) => unknown][] = [
  ["date", (t) => t.date],
  ["symbol", (t) => t.symbol],
  ["setup", (t) => t.setup],
  ["qty", (t) => t.qty],
  ["planned_entry", (t) => t.plannedEntry],
  ["entry", (t) => t.entryPrice],
  ["stop", (t) => t.stop],
  ["target", (t) => t.target],
  ["exit", (t) => t.exitPrice],
  ["exit_reason", (t) => t.exitReason],
  ["result_r", (t) => t.resultR],
  ["result_usd", (t) => t.resultUsd],
  ["entered_at", (t) => t.enteredAt],
  ["exited_at", (t) => t.exitedAt],
  ["rules_followed", (t) => t.rulesFollowed],
  ["rule_breaks", (t) => t.ruleBreaks.join("; ")],
  ["mood", (t) => t.mood],
  ["notes", (t) => t.notes],
  ["paper", (t) => t.paper],
  ["reviewed_at", (t) => t.reviewedAt],
];

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Keep spreadsheet apps from running a cell as a formula.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(trades: Trade[]): string {
  const head = CSV_COLUMNS.map(([k]) => k).join(",");
  const rows = trades.map((t) => CSV_COLUMNS.map(([, get]) => cell(get(t))).join(","));
  return [head, ...rows].join("\r\n") + "\r\n";
}
