// The scanner's daily setups (trader-scanner rules), the same as worker/desk_worker/scanner.py find_setups.
// The replay's history uses them to find the past days your setup really appeared on.

/** Wilder's RSI on closes. */
export function rsi(closes: number[], n = 14): number | null {
  if (closes.length < n + 1) return null;
  const g: number[] = [];
  const lo: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    g.push(Math.max(0, closes[i] - closes[i - 1]));
    lo.push(Math.max(0, closes[i - 1] - closes[i]));
  }
  let ag = g.slice(0, n).reduce((a, x) => a + x, 0) / n;
  let al = lo.slice(0, n).reduce((a, x) => a + x, 0) / n;
  for (let i = n; i < g.length; i++) {
    ag = (ag * (n - 1) + g[i]) / n;
    al = (al * (n - 1) + lo[i]) / n;
  }
  return al ? 100 - 100 / (1 + ag / al) : 100;
}

export const MIN_DAILY = 30;

/** Setup keys for the last close in `c` (oldest first, at least 30 closes). */
export function findSetups(c: number[]): string[] {
  if (c.length < MIN_DAILY) return [];
  const at = (i: number) => c[c.length + i];
  const last = at(-1);
  const hi20 = Math.max(...c.slice(-21, -1));
  const ma20 = c.slice(-20).reduce((a, x) => a + x, 0) / 20;
  const ma20Prev = c.slice(-21, -1).reduce((a, x) => a + x, 0) / 20;
  const run = at(-6) / at(-16) - 1;
  const last5 = c.slice(-5);
  const rng5 = (Math.max(...last5) - Math.min(...last5)) / last;
  const r = rsi(c);
  const rPrev = rsi(c.slice(0, -1));
  const tags: string[] = [];
  if (last > hi20) tags.push("breakout_20d");
  if (run > 0.1 && rng5 < 0.05) tags.push("bull_flag");
  if (at(-2) < ma20Prev && last > ma20) tags.push("reclaim_ma20");
  if (r !== null && r < 30) tags.push("oversold");
  if (rPrev !== null && rPrev < 30 && last > at(-2)) tags.push("oversold_bounce");
  return tags;
}

/** The scanner tags a Planner setup stands for (the Scanner sends both oversold tags to "oversold bounce").
 * "level" has none: any day counts. */
export const SETUP_TAGS: Record<string, string[]> = {
  "20-day breakout": ["breakout_20d"],
  "bull flag": ["bull_flag"],
  "reclaimed 20-day average": ["reclaim_ma20"],
  "oversold bounce": ["oversold", "oversold_bounce"],
};
