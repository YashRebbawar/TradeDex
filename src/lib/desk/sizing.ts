import type { Settings } from "../types";
import { round2 } from "../r";

export type SizeLimit = "max loss per trade" | "budget after cash buffer" | "daily loss left" | "buying power";

export type Size = {
  shares: number;
  decidedBy: SizeLimit | null;
  byLimit: { limit: SizeLimit; shares: number }[];
  riskPerShare: number | null;
  maxLoss: number;
  cost: number;
};

/**
 * Shares allowed by each of the four limits; the smallest wins.
 * `fill` is the worst-case entry price, `riskUsed` today's money already at risk.
 */
export function size(fill: number, stop: number | null, s: Settings, riskUsed: number, buyingPower: number | null): Size {
  const rps = stop !== null && fill > stop ? fill - stop : null;
  if (rps === null || fill <= 0) {
    return { shares: 0, decidedBy: null, byLimit: [], riskPerShare: null, maxLoss: 0, cost: 0 };
  }
  const byLimit: { limit: SizeLimit; shares: number }[] = [
    { limit: "max loss per trade", shares: Math.floor(s.maxLossPerTrade / rps + 1e-9) },
    { limit: "budget after cash buffer", shares: Math.floor((s.budget * (1 - s.cashBufferPct / 100)) / fill + 1e-9) },
    { limit: "daily loss left", shares: Math.floor(Math.max(0, s.maxDailyLoss - riskUsed) / rps + 1e-9) },
  ];
  if (buyingPower !== null) byLimit.push({ limit: "buying power", shares: Math.floor(buyingPower / fill + 1e-9) });
  const min = byLimit.reduce((a, b) => (b.shares < a.shares ? b : a));
  const shares = Math.max(0, min.shares);
  return {
    shares,
    decidedBy: min.limit,
    byLimit,
    riskPerShare: round2(rps),
    maxLoss: round2(rps * shares),
    cost: round2(fill * shares),
  };
}
