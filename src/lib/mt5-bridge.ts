import "server-only";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDemo } from "./data";
import { CHART_FRAMES, toBars, type Bar, type Candles, type ChartFrame, type ChartMarket } from "./mt5-candles";

const MATCH: Record<ChartMarket, string> = { gold: "XAUUSD", btc: "BTCUSD" };
const KEEP_MS = 2_000;
const cache = new Map<string, { at: number; value: Promise<Candles> }>();

/** Asks the MT5 bridge on this machine, with the token only this machine has. Read-only calls only. */
async function ask(op: "candles", args: Record<string, unknown>): Promise<unknown> {
  const token = (await readFile(process.env.MT5_BRIDGE_TOKEN_FILE ?? join(homedir(), "desk-config", "mt5.token"), "utf8")).trim();
  const res = await fetch(`http://127.0.0.1:18812/${op}`, {
    method: "POST",
    headers: { "X-Token": token, "content-type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`MT5 answered ${res.status}`);
  return res.json();
}

async function load(market: ChartMarket, tf: ChartFrame, count: number, now: Date): Promise<Candles> {
  const d = (await ask("candles", { match: MATCH[market], timeframe: tf, count })) as { name: string; tick: number; candles: number[][] };
  if (!d.name.includes(MATCH[market])) throw new Error("MT5 answered with another market");
  return { symbol: d.name, bars: toBars(d.candles, d.tick, now.getTime() / 1000) };
}

export async function mt5Candles(market: ChartMarket, tf: ChartFrame, count: number, now = new Date()): Promise<Candles> {
  if (isDemo()) return demoCandles(market, tf, count, now);
  const key = `${market} ${tf} ${count}`;
  const hit = cache.get(key);
  if (hit && now.getTime() - hit.at < KEEP_MS) return hit.value;
  const entry = { at: now.getTime(), value: load(market, tf, count, now) };
  cache.set(key, entry);
  entry.value.catch(() => cache.get(key) === entry && cache.delete(key));
  return entry.value;
}

/** Made-up candles that pass through the demo trades' prices. */
function demoCandles(market: ChartMarket, tf: ChartFrame, count: number, now: Date): Candles {
  const path: [number, number][] = market === "gold" // hours ago, price
    ? [[2000, 3560], [60, 3676], [26, 3684], [25.8, 3678], [5, 3671], [4.2, 3665], [0.5, 3662.4], [0, 3662.1]]
    : [[4000, 46000], [60, 47900], [20, 48460], [16, 49300], [6, 49325], [5.5, 49090], [1.8, 49672], [0, 49780]];
  const size = market === "gold" ? 1.1 : 60;
  const at = (sec: number) => {
    const h = Math.max(0, (now.getTime() / 1000 - sec) / 3600);
    const i = Math.max(1, path.findIndex(([x]) => x <= h));
    const [[h0, p0], [h1, p1]] = [path[i - 1], path[i]];
    return p0 + ((Math.min(h, h0) - h0) / (h1 - h0)) * (p1 - p0) + size * (Math.sin(sec / 1700) + 0.6 * Math.sin(sec / 611));
  };
  const step = CHART_FRAMES[tf].sec;
  const last = Math.floor(now.getTime() / 1000 / step) * step;
  const bars: Bar[] = Array.from({ length: count }, (_, i) => {
    const time = last - (count - 1 - i) * step;
    const open = at(time);
    const close = at(Math.min(time + step, now.getTime() / 1000));
    return { time, open, close, high: Math.max(open, close) + size * 0.5, low: Math.min(open, close) - size * 0.5 };
  });
  return { symbol: market === "gold" ? "XAUUSDm" : "BTCUSDm", bars };
}
