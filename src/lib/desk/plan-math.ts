// Planner arithmetic: entry, stop and target from the rules the plan names.
// Pure, so the Planner previews it in the browser and the server repeats it.

import { round2 } from "../r";

export type EntryType = "stop_limit" | "limit";
export type StopRule = "range-midpoint" | "range-low" | "price" | "percent" | "atr";
export type TargetRule = "1R" | "2R" | "3R" | "price";

export type PlanInput = {
  symbol: string;
  setup: string;
  orHigh: number | null;
  orLow: number | null;
  entry: number;
  entryType: EntryType;
  stopRule: StopRule;
  stopPrice: number | null;
  stopPercent: number | null;
  atr: number | null;
  atrMultiple: number | null;
  targetRule: TargetRule;
  targetPrice: number | null;
  flatBy: string;
  /** Opening-range length in minutes, for a breakout's replay. */
  orMinutes?: number;
};

/**
 * The worst price the entry can fill at. A stop-limit buy triggers at `entry`
 * and may fill up to its limit, a little above; sizing uses that limit.
 */
export function entryLimit(entry: number, type: EntryType): number {
  if (type === "limit") return round2(entry);
  return round2(entry + Math.max(0.02, entry * 0.001));
}

export function stopFrom(p: PlanInput): number | null {
  switch (p.stopRule) {
    case "range-midpoint":
      return p.orHigh !== null && p.orLow !== null ? round2((p.orHigh + p.orLow) / 2) : null;
    case "range-low":
      return p.orLow !== null ? round2(p.orLow - 0.01) : null;
    case "price":
      return p.stopPrice;
    case "percent":
      return p.stopPercent ? round2(p.entry * (1 - p.stopPercent / 100)) : null;
    case "atr":
      return p.atr && p.atrMultiple ? round2(p.entry - p.atr * p.atrMultiple) : null;
  }
}

/** Targets in R are measured from the worst-case fill, so the reward:risk shown is the one at risk. */
export function targetFrom(p: PlanInput, stop: number | null): number | null {
  if (p.targetRule === "price") return p.targetPrice;
  if (stop === null) return null;
  const fill = entryLimit(p.entry, p.entryType);
  const r = Number(p.targetRule.slice(0, 1));
  return round2(fill + r * (fill - stop));
}

export function rewardRisk(fill: number, stop: number, target: number): number | null {
  const risk = fill - stop;
  return risk > 0 ? round2((target - fill) / risk) : null;
}
