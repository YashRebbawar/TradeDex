import "server-only";
import { supabaseConfigured } from "../supabase/server";
import { setMarketCalendar, zonedParts, type MarketCalendar } from "../market-clock";

const PAPER = "https://paper-api.alpaca.markets";
const FRESH_MS = 12 * 3600_000;
const RETRY_MS = 15 * 60_000;

let current: MarketCalendar | null = null;
let fetchedAt = 0;
let failedAt = 0;
let pending: Promise<MarketCalendar | null> | null = null;

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Turns Alpaca's list of trading days into the holidays and early closes between `start` and `end`. */
export function calendarFromDays(start: string, end: string, days: { date: string; close: string }[]): MarketCalendar {
  const open = new Map(days.map((d) => [d.date, d.close]));
  const holidays: string[] = [];
  const earlyCloses: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const [y, m, dd] = d.split("-").map(Number);
    const wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const close = open.get(d);
    if (close === undefined) holidays.push(d);
    else if (close < "16:00") earlyCloses.push(d);
  }
  return { start, end, holidays, earlyCloses };
}

async function fetchCalendar(now: Date): Promise<MarketCalendar | null> {
  const id = process.env.ALPACA_PAPER_KEY_ID ?? process.env.ALPACA_LIVE_KEY_ID;
  const secret = process.env.ALPACA_PAPER_KEY_ID ? process.env.ALPACA_PAPER_SECRET_KEY : process.env.ALPACA_LIVE_SECRET_KEY;
  if (!id || !secret) return null;
  const base = process.env.ALPACA_PAPER_KEY_ID ? PAPER : "https://api.alpaca.markets";
  const today = zonedParts(now).date;
  const start = addDays(today, -10);
  const end = addDays(today, 400);
  const res = await fetch(`${base}/v2/calendar?start=${start}&end=${end}`, {
    headers: { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Alpaca calendar ${res.status}`);
  const rows = (await res.json()) as { date: string; close: string }[];
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("Alpaca calendar was empty");
  // Alpaca's calendar runs a few years ahead; trust it only as far as its last listed day.
  const last = rows.reduce((a, r) => (r.date > a ? r.date : a), start);
  return calendarFromDays(start, last < end ? last : end, rows);
}

/**
 * The market calendar from Alpaca, read at most twice a day and shared by every request.
 * Also hands it to the market clock, so isTradingDay and closeMinutes follow it.
 * Returns null (and the clock keeps its fixed lists) in demo mode, with no keys, or if Alpaca cannot be reached.
 */
export async function loadMarketCalendar(now = new Date()): Promise<MarketCalendar | null> {
  if (!supabaseConfigured()) return null;
  const t = now.getTime();
  if (current && t - fetchedAt < FRESH_MS) return current;
  if (t - failedAt < RETRY_MS) return current;
  pending ??= fetchCalendar(now)
    .then((c) => {
      if (c) {
        current = c;
        fetchedAt = Date.now();
        setMarketCalendar(c);
      }
      return current;
    })
    .catch((e) => {
      failedAt = Date.now();
      console.warn("market calendar:", e instanceof Error ? e.message : e);
      return current;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
