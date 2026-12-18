import "server-only";
import { isTradingDay, nyTimeToDate, zonedParts } from "../market-clock";
import { demoTrades } from "../data/demo";
import type { Bar5, DailyClose } from "../desk/replay";
import type { MarketData, Quote } from "./types";

// Demo mode only: made-up 5-minute bars and quotes, the same every time for a
// symbol, so the Planner, Scanner and Watchlist can be tried without keys.
// The app labels everything from here as demo data.

const BASE: Record<string, number> = { IBIT: 25.8, SPY: 600, QQQ: 520, AAPL: 230, NVDA: 140, TSLA: 350, AMD: 150, META: 600, MSFT: 430, AMZN: 210 };

function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

export const demoBase = (symbol: string) => BASE[symbol] ?? 20 + (hash(symbol) % 280);

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export class DemoData implements MarketData {
  readonly kind = "demo" as const;

  async bars5m(symbol: string, start: Date, end: Date): Promise<Bar5[]> {
    const r = rng(hash(symbol));
    const out: Bar5[] = [];
    let p = demoBase(symbol);
    let day = zonedParts(start).date;
    const last = zonedParts(end).date;
    for (; day <= last; day = addDays(day, 1)) {
      if (!isTradingDay(day)) continue;
      const open = nyTimeToDate(day, 9 * 60 + 30).getTime();
      p *= 1 + 0.008 * gauss(r);
      for (let i = 0; i < 78; i++) {
        const t = open + i * 300_000;
        if (t + 300_000 > end.getTime()) break;
        const sigma = 0.0016 * (1 + 1.6 * Math.exp(-i / 6) + 0.6 * Math.exp(-(77 - i) / 6));
        const o = p;
        const c = o * (1 + sigma * gauss(r));
        const h = Math.max(o, c) * (1 + Math.abs(sigma * 0.6 * gauss(r)));
        const l = Math.min(o, c) * (1 - Math.abs(sigma * 0.6 * gauss(r)));
        out.push({ t: new Date(t).toISOString(), o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2) });
        p = c;
      }
    }
    return out;
  }

  /** The last 5-minute close of each made-up day, so the daily rules and the bars agree. */
  async dailyCloses(symbol: string, start: Date, end: Date): Promise<DailyClose[]> {
    const last = new Map<string, number>();
    for (const b of await this.bars5m(symbol, start, end)) last.set(zonedParts(new Date(b.t)).date, b.c);
    return [...last].map(([date, c]) => ({ date, c }));
  }

  async quotes(symbols: string[]): Promise<Record<string, Quote>> {
    const now = new Date().toISOString();
    const open = new Map(demoTrades(new Date()).filter((t) => t.exitPrice === null && t.lastPrice).map((t) => [t.symbol, t]));
    return Object.fromEntries(
      symbols.map((s) => {
        const t = open.get(s);
        if (t?.lastPrice) return [s, { price: t.lastPrice, prevClose: +(t.lastPrice / 1.012).toFixed(2), at: t.lastPriceAt ?? now }];
        const prev = demoBase(s);
        const move = ((hash(`${s}:move`) % 900) - 400) / 10000; // -4% to +5%
        return [s, { price: +(prev * (1 + move)).toFixed(2), prevClose: prev, at: now }];
      }),
    );
  }
}
