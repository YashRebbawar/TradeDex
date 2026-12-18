import "server-only";
import type { MacroEvent } from "../calendar";
import { supabaseServer } from "../supabase/server";
import { demoScanRuns } from "./demo-scan";
import { store } from "./demo";
import { isDemo } from "./index";

// Calendars written by the worker: top US releases (FXMacroData) and earnings dates (FMP).

export type Feed = { fetchedAt: string | null; rows: number; lastError: string | null };
export type Feeds = { macro: Feed | null; earnings: Feed | null };

type Row = Record<string, unknown>;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));

function demoMacro(now: Date): MacroEvent[] {
  // The `days`-th weekday from today, so demo releases never land on a weekend.
  const at = (days: number, utcHour: number, min = 0) => {
    const d = new Date(now);
    for (let left = days; left > 0; ) {
      d.setUTCDate(d.getUTCDate() + 1);
      if (d.getUTCDay() % 6 !== 0) left--;
    }
    d.setUTCHours(utcHour, min, 0, 0);
    return d.toISOString();
  };
  return [
    { key: "d1", at: at(1, 13, 30), timeKnown: true, name: "CPI (Consumer Price Index)", kind: "inflation", top: true, source: "Bureau of Labor Statistics" },
    { key: "d2", at: at(1, 13, 30), timeKnown: true, name: "Core CPI", kind: "core_inflation", top: true, source: "Bureau of Labor Statistics" },
    { key: "d3", at: at(3, 15, 0), timeKnown: false, name: "20-Year Bond Auction", kind: "treasury_auction", top: false, source: "U.S. Department of the Treasury" },
    { key: "d4", at: at(4, 19, 0), timeKnown: true, name: "Fed rate decision", kind: "policy_rate", top: true, source: "Federal Reserve Board" },
    { key: "d5", at: at(6, 13, 30), timeKnown: true, name: "Non-Farm Payrolls", kind: "non_farm_payrolls", top: true, source: "Bureau of Labor Statistics" },
  ];
}

/** Releases from a day ago to `days` ahead, oldest first. */
export async function listMacroEvents(now: Date, days = 7): Promise<MacroEvent[]> {
  const from = new Date(now.getTime() - 86_400_000).toISOString();
  const to = new Date(now.getTime() + days * 86_400_000).toISOString();
  if (isDemo()) return demoMacro(now).filter((e) => e.at >= from && e.at <= to);
  const db = await supabaseServer();
  const { data, error } = await db.from("macro_events").select("*").gte("at", from).lte("at", to).order("at").limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: Row) => ({
    key: String(r.key), at: String(r.at), timeKnown: Boolean(r.time_known), name: String(r.name), kind: String(r.kind),
    top: Boolean(r.top), source: String(r.source ?? ""),
  }));
}

/** The next earnings date on or after `today` (New York date) for each symbol that has one in the coming two weeks. */
export async function nextEarnings(today: string, symbols?: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (isDemo()) {
    const hits = demoScanRuns(new Date(`${today}T15:00:00Z`)).flatMap((r) => r.hits.map((h) => h.symbol));
    const picks = [...new Set([...hits, ...store.watchlist.map((w) => w.symbol)])];
    if (picks[0]) out[picks[0]] = today;
    if (picks[2]) out[picks[2]] = addDays(today, 1);
    if (picks[4]) out[picks[4]] = addDays(today, 4);
    return symbols ? Object.fromEntries(Object.entries(out).filter(([s]) => symbols.includes(s))) : out;
  }
  if (symbols && !symbols.length) return out;
  const db = await supabaseServer();
  let q = db.from("earnings_dates").select("symbol, day").gte("day", today).order("day").limit(5000);
  if (symbols) q = q.in("symbol", symbols);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  for (const r of (data ?? []) as Row[]) out[String(r.symbol)] ??= String(r.day);
  return out;
}

export async function getFeeds(): Promise<Feeds> {
  if (isDemo()) {
    const f = { fetchedAt: new Date().toISOString(), rows: 5, lastError: null };
    return { macro: f, earnings: f };
  }
  const db = await supabaseServer();
  const { data, error } = await db.from("calendar_feeds").select("*");
  if (error) throw new Error(error.message);
  const pick = (feed: string): Feed | null => {
    const r = (data ?? []).find((x: Row) => x.feed === feed) as Row | undefined;
    return r ? { fetchedAt: (r.fetched_at as string) ?? null, rows: Number(r.rows ?? 0), lastError: (r.last_error as string) ?? null } : null;
  };
  return { macro: pick("macro"), earnings: pick("earnings") };
}
