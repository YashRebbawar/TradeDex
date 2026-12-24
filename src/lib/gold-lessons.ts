import type { Paper, PaperTrade } from "@/lib/data/gold";

/** Closed trades one group needs before the daily review may turn a loss into a rule (docs/gold-daily-review.md). */
export const TRADES_FOR_A_RULE = 30;

export type Pattern = { key: string; title: string; meaning: string; good: boolean };

const PATTERNS: Record<string, Pattern> = {
  wrong: { key: "wrong", good: false, title: "Went the wrong way", meaning: "Gold did not turn where the desk expected, and the trade hit its stop." },
  near: { key: "near", good: false, title: "Almost made it, then turned back", meaning: "It nearly reached the first target. If this keeps happening, a closer target may work better." },
  faded: { key: "faded", good: false, title: "Started well, then failed", meaning: "It moved the right way at first, but not far enough before hitting its stop." },
  quiet: { key: "quiet", good: false, title: "Went nowhere", meaning: "Gold did not move enough before the time limit. That hour may be too quiet." },
  won: { key: "won", good: true, title: "Reached its target", meaning: "The trade worked as planned." },
};

/** The one plain-words pattern a closed trade belongs to. */
export function patternOf(t: Pick<PaperTrade, "result" | "tags">): Pattern {
  if (t.result === "tp1" || t.result === "tp2" || t.result === "tp3") return PATTERNS.won;
  if (t.result === "expired") return PATTERNS.quiet;
  if (t.tags.includes("target_too_far")) return PATTERNS.near;
  if (t.tags.includes("wrong_direction")) return PATTERNS.wrong;
  return PATTERNS.faded;
}

/** Every pattern seen in the closed trades, most frequent first. */
export function patterns(trades: PaperTrade[]): { pattern: Pattern; n: number; pnl: number }[] {
  const by = new Map<string, { pattern: Pattern; n: number; pnl: number }>();
  for (const t of trades) {
    const pattern = patternOf(t);
    const row = by.get(pattern.key) ?? { pattern, n: 0, pnl: 0 };
    by.set(pattern.key, { pattern, n: row.n + 1, pnl: row.pnl + (t.pnlUsd ?? 0) });
  }
  return [...by.values()].sort((a, b) => b.n - a.n);
}

/** The losing setup with the most trades: the one closest to being judged. */
export function nearestRule(groups: Paper["groups"]): { name: string; n: number } | null {
  const losing = Object.entries(groups.setup ?? {}).filter(([, g]) => g.pnl < 0).sort((a, b) => b[1].n - a[1].n);
  return losing.length ? { name: losing[0][0], n: losing[0][1].n } : null;
}
