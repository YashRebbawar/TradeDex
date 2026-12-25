import "server-only";
import { isDemo } from "./data";

// Live Bitcoin price for display, from TradingView's public scanner (Coinbase's feed, no key).
// Display only: signals and trades use the MT5 broker's own prices.

export type BtcLive = { price: number; high: number | null; low: number | null; change: number | null; at: string };

const URL = "https://scanner.tradingview.com/crypto/scan";
export const BTC_TICKER = "COINBASE:BTCUSD";
const KEEP_MS = 2_000;
let cache: { at: number; value: Promise<BtcLive> } | null = null;

const num = (x: unknown) => (typeof x === "number" ? x : null);

async function load(at: string): Promise<BtcLive> {
  const res = await fetch(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ symbols: { tickers: [BTC_TICKER], query: { types: [] } }, columns: ["close", "high", "low", "change"] }),
    signal: AbortSignal.timeout(4_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`TradingView answered ${res.status}`);
  const d = ((await res.json()) as { data?: { d: unknown[] }[] }).data?.[0]?.d;
  const price = num(d?.[0]);
  if (!d || price === null) throw new Error("TradingView sent no Bitcoin price");
  return { price, high: num(d[1]), low: num(d[2]), change: num(d[3]), at };
}

export async function btcLive(now = new Date()): Promise<BtcLive> {
  if (isDemo()) {
    return { price: +(49782 + Math.sin(now.getTime() / 7_000) * 14).toFixed(2), high: 50261, low: 48905, change: 0.84, at: now.toISOString() };
  }
  if (!cache || now.getTime() - cache.at >= KEEP_MS) {
    const entry = { at: now.getTime(), value: load(now.toISOString()) };
    cache = entry;
    entry.value.catch(() => { if (cache === entry) cache = null; });
  }
  return cache.value;
}
