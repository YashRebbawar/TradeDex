import type { Settings, Trade } from "./types";
import { maxLossAtStop, round2 } from "./r";

export const isClosed = (t: Trade) => t.exitPrice !== null;

export type SetupStats = {
  setup: string;
  trades: number;
  /** Trades with a result in R (a stop was set). */
  measured: number;
  winRate: number | null;
  avgR: number | null;
  totalR: number;
  totalUsd: number;
  bestR: number | null;
  worstR: number | null;
};

export function statsBySetup(trades: Trade[]): SetupStats[] {
  const groups = new Map<string, Trade[]>();
  for (const t of trades.filter(isClosed)) {
    groups.set(t.setup, [...(groups.get(t.setup) ?? []), t]);
  }
  const rows = [...groups.entries()].map(([setup, ts]) => summarize(setup, ts));
  return rows.sort((a, b) => b.trades - a.trades || a.setup.localeCompare(b.setup));
}

export function summarize(label: string, trades: Trade[]): SetupStats {
  const closed = trades.filter(isClosed);
  const rs = closed.map((t) => t.resultR).filter((r): r is number => r !== null);
  const wins = closed.filter((t) => (t.resultUsd ?? 0) > 0).length;
  return {
    setup: label,
    trades: closed.length,
    measured: rs.length,
    winRate: closed.length ? wins / closed.length : null,
    avgR: rs.length ? round2(rs.reduce((a, b) => a + b, 0) / rs.length) : null,
    totalR: round2(rs.reduce((a, b) => a + b, 0)),
    totalUsd: round2(closed.reduce((a, t) => a + (t.resultUsd ?? 0), 0)),
    bestR: rs.length ? Math.max(...rs) : null,
    worstR: rs.length ? Math.min(...rs) : null,
  };
}

export type CurvePoint = { at: string; symbol: string; r: number; cumR: number; drawdownR: number };

/** Cumulative R in exit order, with the drawdown from the running peak. */
export function equityCurve(trades: Trade[]): CurvePoint[] {
  const closed = trades
    .filter((t) => isClosed(t) && t.resultR !== null)
    .sort((a, b) => (a.exitedAt ?? "").localeCompare(b.exitedAt ?? ""));
  let cum = 0;
  let peak = 0;
  return closed.map((t) => {
    cum = round2(cum + (t.resultR as number));
    peak = Math.max(peak, cum);
    return { at: t.exitedAt as string, symbol: t.symbol, r: t.resultR as number, cumR: cum, drawdownR: round2(cum - peak) };
  });
}

export function maxDrawdown(curve: CurvePoint[]): number {
  return curve.reduce((m, p) => Math.min(m, p.drawdownR), 0);
}

export type RuleBreak = { trade: Trade; reasons: string[] };

export function ruleBreaks(trades: Trade[]): RuleBreak[] {
  return trades
    .filter((t) => t.ruleBreaks.length > 0)
    .map((t) => ({ trade: t, reasons: t.ruleBreaks }))
    .sort((a, b) => b.trade.enteredAt.localeCompare(a.trade.enteredAt));
}

export type LimitsUsed = {
  tradesUsed: number;
  maxTrades: number;
  /** Money at risk today: realised losses plus what open trades lose at their stops. */
  riskUsed: number;
  maxDailyLoss: number;
  maxLossPerTrade: number;
  realisedUsd: number;
  realisedR: number;
};

export function limitsUsed(trades: Trade[], settings: Settings, nyDate: string): LimitsUsed {
  const today = trades.filter((t) => t.date === nyDate);
  const closed = today.filter(isClosed);
  const realisedLoss = closed.reduce((a, t) => a + Math.min(0, t.resultUsd ?? 0), 0);
  const openRisk = today
    .filter((t) => !isClosed(t))
    .reduce((a, t) => a + (maxLossAtStop(t.entryPrice, t.stop, t.qty) ?? 0), 0);
  return {
    tradesUsed: today.length,
    maxTrades: settings.maxTradesPerDay,
    riskUsed: round2(-realisedLoss + openRisk),
    maxDailyLoss: settings.maxDailyLoss,
    maxLossPerTrade: settings.maxLossPerTrade,
    realisedUsd: round2(closed.reduce((a, t) => a + (t.resultUsd ?? 0), 0)),
    realisedR: round2(closed.reduce((a, t) => a + (t.resultR ?? 0), 0)),
  };
}

/** Phase 4 gate: live trading unlocks only after 40+ reviewed paper trades with average R above 0. */
export function liveGate(trades: Trade[]) {
  const paper = trades.filter((t) => t.paper && isClosed(t));
  const s = summarize("paper", paper);
  return { trades: paper.length, avgR: s.avgR, passed: paper.length >= 40 && (s.avgR ?? 0) > 0 };
}

/** Phase 2 gate: 10 paper trades through the Order desk, none entered without an approved ticket. */
export function deskGate(trades: Trade[]) {
  const unapproved = trades.filter((t) => t.ruleBreaks.includes("Entry without an approved ticket"));
  const viaDesk = trades.filter((t) => t.paper && isClosed(t) && !t.ruleBreaks.includes("Entry without an approved ticket"));
  return { trades: viaDesk.length, unapproved: unapproved.length, passed: viaDesk.length >= 10 && unapproved.length === 0 };
}
