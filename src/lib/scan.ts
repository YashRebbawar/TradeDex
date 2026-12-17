// Scanner helpers: labels, when a hit is stale, the link that prefills the
// Planner, and the Phase 3 gate. Pure, so they are tested and shared.

import type { ScanHit, ScanRun } from "./types";
import { nyTimeToDate, zonedParts } from "./market-clock";

export const SETUP_LABEL: Record<string, string> = {
  orb: "opening-range breakout",
  breakout_20d: "20-day breakout",
  bull_flag: "bull flag",
  reclaim_ma20: "reclaimed 20-day average",
  oversold: "oversold",
  oversold_bounce: "oversold bounce",
};

/** The Planner's setup for a scanner tag. */
const PLANNER_SETUP: Record<string, string> = {
  orb: "opening-range breakout",
  breakout_20d: "20-day breakout",
  bull_flag: "bull flag",
  reclaim_ma20: "reclaimed 20-day average",
  oversold: "oversold bounce",
  oversold_bounce: "oversold bounce",
};

/** A breakout hit is stale once the price ran 1% past it or fell back into the range; a daily hit once it moved 3%, or a day later. */
export const ORB_RUN_PCT = 1;
export const DAILY_MOVE_PCT = 3;

export function staleReason(hit: ScanHit, run: Pick<ScanRun, "type" | "tradingDate">, today: string, last: number | null): string | null {
  if (run.tradingDate !== today) return `from ${run.tradingDate}`;
  if (last === null) return null;
  if (run.type === "orb") {
    if (hit.orHigh !== undefined && last <= hit.orHigh) return "back inside the range";
    if (last >= hit.price * (1 + ORB_RUN_PCT / 100)) return `ran ${(((last / hit.price) - 1) * 100).toFixed(1)}% past the hit`;
    return null;
  }
  const move = (last / hit.price - 1) * 100;
  return Math.abs(move) >= DAILY_MOVE_PCT ? `moved ${move > 0 ? "+" : ""}${move.toFixed(1)}% since the scan` : null;
}

export function planLink(hit: ScanHit, type: ScanRun["type"]): string {
  const q = new URLSearchParams({ setup: PLANNER_SETUP[hit.setups[0]] ?? "level" });
  if (type === "orb" && hit.orHigh !== undefined && hit.orLow !== undefined) {
    q.set("orHigh", hit.orHigh.toFixed(2));
    q.set("orLow", hit.orLow.toFixed(2));
    q.set("entry", (hit.orHigh + 0.01).toFixed(2));
    q.set("entryType", "stop_limit");
  } else {
    q.set("entryType", "limit");
  }
  return `/plan/${encodeURIComponent(hit.symbol)}?${q}`;
}

export type ScanFilter = { minPrice: number | null; minVolume: number | null; sector: string; watchOnly: boolean; setup: string };

export function filterHits(hits: ScanHit[], f: ScanFilter, watch: Set<string>): ScanHit[] {
  return hits.filter(
    (h) =>
      (f.minPrice === null || h.price >= f.minPrice) &&
      (f.minVolume === null || h.volume >= f.minVolume) &&
      (!f.sector || h.sector === f.sector) &&
      (!f.watchOnly || watch.has(h.symbol)) &&
      (!f.setup || h.setups.includes(f.setup)),
  );
}

export const GATE_NAMES = 200;
export const GATE_BY_MIN = 9 * 60 + 55;

export type ScanGateDay = { date: string; scanned: number; finished: string | null; met: boolean };

/** Phase 3 gate: the first opening-range scan of a day covered 200 names and finished by 9:55 ET. */
export function scanGate(runs: ScanRun[]): { pass: boolean; days: ScanGateDay[] } {
  const first = new Map<string, ScanRun>();
  for (const r of runs) {
    if (r.type !== "orb") continue;
    const seen = first.get(r.tradingDate);
    if (!seen || r.asOf < seen.asOf) first.set(r.tradingDate, r);
  }
  const days = [...first.values()]
    .sort((a, b) => b.tradingDate.localeCompare(a.tradingDate))
    .map((r) => {
      const fin = r.finishedAt ? new Date(r.finishedAt) : null;
      const deadline = nyTimeToDate(r.tradingDate, GATE_BY_MIN);
      const p = fin ? zonedParts(fin) : null;
      return {
        date: r.tradingDate,
        scanned: r.scanned,
        finished: p ? `${String(Math.floor(p.minutes / 60)).padStart(2, "0")}:${String(p.minutes % 60).padStart(2, "0")}` : null,
        met: !!fin && fin.getTime() <= deadline.getTime() && r.scanned >= GATE_NAMES,
      };
    });
  return { pass: days.some((d) => d.met), days };
}
