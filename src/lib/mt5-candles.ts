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
