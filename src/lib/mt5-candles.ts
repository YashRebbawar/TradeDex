// The MT5 broker's candles, as the chart on the account pages uses them. Shared by the server and the browser.

export const CHART_FRAMES = { "5min": { label: "5m", sec: 300 }, "15min": { label: "15m", sec: 900 }, "1h": { label: "1h", sec: 3600 }, "4h": { label: "4h", sec: 14_400 } } as const;
export type ChartFrame = keyof typeof CHART_FRAMES;
export type ChartMarket = "gold" | "btc";
export type Bar = { time: number; open: number; high: number; low: number; close: number };
export type Candles = { symbol: string; bars: Bar[] };

export const isChartFrame = (x: unknown): x is ChartFrame => typeof x === "string" && Object.hasOwn(CHART_FRAMES, x);

/** The bridge's rows in UTC seconds. A broker clock ahead of UTC shows in its latest tick; an old tick only means a quiet
 *  market, so only a tick from the future moves the times (as in worker/desk_worker/btc.py). */
export function toBars(rows: number[][], tick: number, nowSec: number): Bar[] {
  const offset = Math.max(0, Math.round((tick - nowSec) / 1800) * 1800);
  return rows.map(([t, open, high, low, close]) => ({ time: t - offset, open, high, low, close }));
}

/** The start of the candle a moment falls in, or null when it is before the first candle shown. */
export function barAt(bars: Pick<Bar, "time">[], sec: number): number | null {
  if (!bars.length || sec < bars[0].time) return null;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (bars[mid].time <= sec) lo = mid;
    else hi = mid - 1;
  }
  return bars[lo].time;
}

/** Widens the candles' price range to take in the order's levels, nearest first, but never so far that the candles
 *  turn into a flat line: past three times their own height a level is left out of view. */
export function fitLevels(candles: { minValue: number; maxValue: number }, levels: number[]) {
  const limit = (candles.maxValue - candles.minValue) * 3;
  const away = (p: number) => Math.max(candles.minValue - p, p - candles.maxValue, 0);
  let fit = candles;
  for (const p of [...levels].sort((a, b) => away(a) - away(b))) {
    const next = { minValue: Math.min(fit.minValue, p), maxValue: Math.max(fit.maxValue, p) };
    if (next.maxValue - next.minValue <= limit) fit = next;
  }
  return fit;
}
