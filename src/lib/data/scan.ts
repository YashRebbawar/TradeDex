import "server-only";
import { randomUUID } from "node:crypto";
import type { NewsItem, ScanRun, WatchItem } from "../types";
import { supabaseServer } from "../supabase/server";
import { store } from "./demo";
import { demoNews, demoScanRuns } from "./demo-scan";
import { isDemo } from "./index";

// Scan runs and news are written by the worker; the browser reads them.
// The watchlist is the user's own list. Demo mode keeps sample data in memory.

type Row = Record<string, unknown>;

function runFromRow(r: Row): ScanRun {
  return {
    id: String(r.id),
    type: r.type as ScanRun["type"],
    tradingDate: String(r.trading_date),
    asOf: String(r.as_of),
    startedAt: (r.started_at as string) ?? null,
    finishedAt: (r.finished_at as string) ?? null,
    requested: Number(r.requested ?? 0),
    scanned: Number(r.scanned ?? 0),
    usable: Number(r.usable ?? 0),
    failed: Number(r.failed ?? 0),
    cutoff: (r.cutoff as string) ?? null,
    hits: (r.hits as ScanRun["hits"]) ?? [],
    note: (r.note as string) ?? null,
  };
}

/** Scan runs of the last `days` trading days, newest first. */
export async function listScanRuns(now: Date, sinceDate: string): Promise<ScanRun[]> {
  if (isDemo()) return demoScanRuns(now).filter((r) => r.tradingDate >= sinceDate);
  const db = await supabaseServer();
  const { data, error } = await db
    .from("scan_runs")
    .select("*")
    .gte("trading_date", sinceDate)
    .order("as_of", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []).map(runFromRow);
}

function watchFromRow(r: Row): WatchItem {
  return {
    id: String(r.id),
    symbol: String(r.symbol),
    source: r.source as WatchItem["source"],
    setupTag: (r.setup_tag as string) ?? null,
    addedAt: String(r.added_at),
    nextEarnings: (r.next_earnings as string) ?? null,
    note: String(r.note ?? ""),
  };
}

export async function listWatchlist(): Promise<WatchItem[]> {
  if (isDemo()) return [...store.watchlist].sort((a, b) => a.symbol.localeCompare(b.symbol));
  const db = await supabaseServer();
  const { data, error } = await db.from("watchlist").select("*").order("symbol");
  if (error) throw new Error(error.message);
  return (data ?? []).map(watchFromRow);
}

export async function addToWatchlist(symbol: string, source: WatchItem["source"], setupTag: string | null): Promise<void> {
  if (isDemo()) {
    if (!store.watchlist.some((w) => w.symbol === symbol))
      store.watchlist.push({ id: randomUUID(), symbol, source, setupTag, addedAt: new Date().toISOString(), nextEarnings: null, note: "" });
    return;
  }
  const db = await supabaseServer();
  const { error } = await db.from("watchlist").upsert({ symbol, source, setup_tag: setupTag }, { onConflict: "user_id,symbol", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

export async function removeFromWatchlist(id: string): Promise<void> {
  if (isDemo()) {
    store.watchlist = store.watchlist.filter((w) => w.id !== id);
    return;
  }
  const db = await supabaseServer();
  const { error } = await db.from("watchlist").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function updateWatchItem(id: string, nextEarnings: string | null, note: string): Promise<void> {
  if (isDemo()) {
    const w = store.watchlist.find((x) => x.id === id);
    if (w) Object.assign(w, { nextEarnings, note });
    return;
  }
  const db = await supabaseServer();
  const { error } = await db.from("watchlist").update({ next_earnings: nextEarnings, note }).eq("id", id);
  if (error) throw new Error(error.message);
}

function newsFromRow(r: Row): NewsItem {
  return {
    id: String(r.id),
    symbol: String(r.symbol),
    source: String(r.source),
    kind: (r.kind as NewsItem["kind"]) ?? "headline",
    form: (r.form as string) ?? null,
    important: Boolean(r.important),
    title: String(r.title),
    summary: String(r.summary ?? ""),
    url: String(r.url),
    tags: (r.tags as string[]) ?? [],
    touches: (r.touches as string[]) ?? [],
    publishedAt: String(r.published_at),
    seen: Boolean(r.seen),
  };
}

/** News for these symbols since `sinceIso`, newest first; an item that touches several symbols appears once. */
export async function listNews(symbols: string[], sinceIso: string, now: Date): Promise<NewsItem[]> {
  if (!symbols.length) return [];
  if (isDemo()) return demoNews(symbols, now).filter((n) => n.publishedAt >= sinceIso);
  const db = await supabaseServer();
  const list = symbols.map((s) => `"${s}"`).join(",");
  const { data, error } = await db
    .from("news_items")
    .select("*")
    .or(`symbol.in.(${list}),touches.ov.{${list}}`)
    .gte("published_at", sinceIso)
    .order("published_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(error.message);
  return (data ?? []).map(newsFromRow);
}

export async function markNewsSeen(ids: string[]): Promise<void> {
  if (!ids.length) return;
  if (isDemo()) {
    ids.forEach((id) => store.seenNews.add(id));
    return;
  }
  const db = await supabaseServer();
  const { error } = await db.from("news_items").update({ seen: true }).in("id", ids);
  if (error) throw new Error(error.message);
}
