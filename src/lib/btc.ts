// Bitcoin timeframes, shared by the server and the browser.

export const BTC_TIMEFRAMES = ["5min", "15min", "1h", "4h"] as const;
export type BtcTimeframe = (typeof BTC_TIMEFRAMES)[number];

/** `past`: average result per trade, as a share of the amount risked, over 2023 to November 2026 at a cost of 0.04%
 *  of the price (worker/desk_worker/btc_backtest.py). Update it when the rules change. */
export const BTC_FRAME: Record<BtcTimeframe, { label: string; short: string; minutes: number; minAdx: number; above: string; life: string; past: { trades: number; won: number; r: number } }> = {
  "5min": { label: "5-minute", short: "5m", minutes: 5, minAdx: 25, above: "15-minute", life: "4 hours", past: { trades: 3934, won: 0.39, r: -0.18 } },
  "15min": { label: "15-minute", short: "15m", minutes: 15, minAdx: 25, above: "1-hour", life: "12 hours", past: { trades: 1190, won: 0.41, r: -0.072 } },
  "1h": { label: "1-hour", short: "1h", minutes: 60, minAdx: 0, above: "4-hour", life: "48 hours", past: { trades: 570, won: 0.44, r: 0.087 } },
  "4h": { label: "4-hour", short: "4h", minutes: 240, minAdx: 0, above: "daily", life: "8 days", past: { trades: 139, won: 0.42, r: 0.062 } },
};

export type BtcSignal = {
  id: string;
  createdAt: string;
  candleAt: string;
  timeframe: BtcTimeframe;
  side: "buy" | "sell";
  entry: number;
  stop: number;
  tp: [number, number, number];
  risk: number;
  spread: number;
  reasoning: string;
  outcome: "open" | "tp1" | "tp2" | "tp3" | "stop" | "expired";
  outcomeAt: string | null;
  resultR: number | null;
  pnlUsd: number | null;
  pattern: string | null;
  lesson: string | null;
};

/** Lots per trade: 0.01 lot is 0.01 Bitcoin. */
export const BTC_LOTS = 0.01;
/** What closes at each target, and how far away it is in multiples of the risk (gold.LADDER in the worker). */
export const BTC_LADDER = [{ share: 40, r: 1.5 }, { share: 30, r: 2.5 }, { share: 30, r: 4 }] as const;

/** An open signal's result at this price: multiples of its risk, and dollars after the spread. `units` is the dollars
 *  each $1 of price movement makes: 0.01 for 0.01 lot of Bitcoin, 1 for 0.01 lot of gold. */
export function liveResult(s: Pick<BtcSignal, "side" | "entry" | "risk" | "spread">, price: number, units: number = BTC_LOTS): { r: number; usd: number } {
  const move = (price - s.entry) * (s.side === "buy" ? 1 : -1);
  return { r: move / s.risk, usd: (move - s.spread) * units };
}

export const isBtcTimeframe = (x: unknown): x is BtcTimeframe => BTC_TIMEFRAMES.includes(x as BtcTimeframe);

/** How often each pattern happened and what it made, most frequent first. */
export function btcPatterns(signals: Pick<BtcSignal, "pattern" | "pnlUsd">[]): { title: string; n: number; pnl: number }[] {
  const by = new Map<string, { title: string; n: number; pnl: number }>();
  for (const s of signals) {
    if (!s.pattern || s.pnlUsd === null) continue;
    const row = by.get(s.pattern) ?? { title: s.pattern, n: 0, pnl: 0 };
    by.set(s.pattern, { ...row, n: row.n + 1, pnl: row.pnl + s.pnlUsd });
  }
  return [...by.values()].sort((a, b) => b.n - a.n);
}

/** Paper results per timeframe. */
export function btcByFrame(signals: Pick<BtcSignal, "timeframe" | "pnlUsd">[]): { timeframe: BtcTimeframe; n: number; won: number; pnl: number }[] {
  return BTC_TIMEFRAMES.map((timeframe) => {
    const v = signals.filter((s) => s.timeframe === timeframe && s.pnlUsd !== null);
    return { timeframe, n: v.length, won: v.filter((s) => s.pnlUsd! > 0).length, pnl: v.reduce((a, s) => a + s.pnlUsd!, 0) };
  });
}
