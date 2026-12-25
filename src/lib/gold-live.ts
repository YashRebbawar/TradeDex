import "server-only";
import { isDemo } from "./data";

// A live gold quote for display. TradingView's public scanner
// (the same source the xauusd-trading skill's fetch_price.sh uses), OANDA's feed: no key, no credits.
// Display only: signals still come from Twelve Data candles.

export type GoldLive = { price: number; bid: number | null; ask: number | null; high: number | null; low: number | null; change: number | null; at: string; source: string };

const URL = "https://scanner.tradingview.com/cfd/scan";
const TICKER = "OANDA:XAUUSD";
const KEEP_MS = 2_000;
let cache: { at: number; value: GoldLive } | null = null;

export async function goldLive(now = new Date()): Promise<GoldLive> {
  if (isDemo()) {
    const wobble = Math.sin(now.getTime() / 7_000) * 0.8;
    const mid = 3648.1 + wobble;
    return { price: +mid.toFixed(2), bid: +(mid - 0.07).toFixed(2), ask: +(mid + 0.07).toFixed(2), high: 3668.4, low: 3641.7, change: -0.42, at: now.toISOString(), source: "demo" };
  }
  if (cache && now.getTime() - cache.at < KEEP_MS) return cache.value;
  const res = await fetch(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ symbols: { tickers: [TICKER], query: { types: [] } }, columns: ["close", "bid", "ask", "high", "low", "change"] }),
    signal: AbortSignal.timeout(4_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`TradingView answered ${res.status}`);
  const body = (await res.json()) as { data?: { s: string; d: (number | null)[] }[] };
  const d = body.data?.[0]?.d;
  if (!d || typeof d[0] !== "number") throw new Error("TradingView sent no gold quote");
  const value = { price: d[0], bid: d[1] ?? null, ask: d[2] ?? null, high: d[3] ?? null, low: d[4] ?? null, change: d[5] ?? null, at: now.toISOString(), source: "OANDA via TradingView" };
  cache = { at: now.getTime(), value };
  return value;
}
