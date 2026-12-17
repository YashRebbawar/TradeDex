import "server-only";
import type { Desk, Settings, Trade } from "../types";
import { supabaseConfigured, supabaseServer } from "../supabase/server";
import { DEFAULT_SETTINGS, demoDesk, demoSaveSettings, demoUpdateNotes } from "./demo";

export const isDemo = () => !supabaseConfigured();

/** Everything the pages read: settings, trades, and when the worker last synced. */
export async function getDesk(now: Date): Promise<Desk> {
  if (isDemo()) return demoDesk(now);
  const db = await supabaseServer();
  const [settings, trades, worker] = await Promise.all([
    db.from("settings").select("*").maybeSingle(),
    db.from("trades").select("*").order("entered_at", { ascending: false }).limit(2000),
    db.from("worker_state").select("last_fill_sync").maybeSingle(),
  ]);
  if (settings.error) throw settings.error;
  if (trades.error) throw trades.error;
  return {
    settings: settings.data ? settingsFromRow(settings.data) : { ...DEFAULT_SETTINGS },
    trades: (trades.data ?? []).map(tradeFromRow),
    lastSyncAt: worker.data?.last_fill_sync ?? null,
    demo: false,
  };
}

export async function saveSettings(s: Settings): Promise<void> {
  if (isDemo()) return demoSaveSettings(s);
  const db = await supabaseServer();
  const { error } = await db.from("settings").upsert(settingsToRow(s));
  if (error) throw new Error(error.message);
}

export async function updateTradeNotes(id: string, notes: string, mood: string | null): Promise<void> {
  if (isDemo()) return demoUpdateNotes(id, notes, mood);
  const db = await supabaseServer();
  const { error } = await db
    .from("trades")
    .update({ notes, mood, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const hhmm = (v: unknown) => (typeof v === "string" ? v.slice(0, 5) : null);

function settingsFromRow(r: Row): Settings {
  return {
    budget: Number(r.budget),
    cashBufferPct: Number(r.cash_buffer_pct),
    maxLossPerTrade: Number(r.max_loss_per_trade),
    maxDailyLoss: Number(r.max_daily_loss),
    maxTradesPerDay: Number(r.max_trades_per_day),
    minRewardRisk: Number(r.min_reward_risk),
    entryWindowStart: hhmm(r.entry_window_start) ?? DEFAULT_SETTINGS.entryWindowStart,
    entryWindowEnd: hhmm(r.entry_window_end) ?? DEFAULT_SETTINGS.entryWindowEnd,
    flatBy: hhmm(r.flat_by) ?? DEFAULT_SETTINGS.flatBy,
    paper: Boolean(r.paper),
    blocked: (r.blocked as string[]) ?? [],
    timeZone: String(r.time_zone ?? DEFAULT_SETTINGS.timeZone),
    notifyEmail: String(r.notify_email ?? ""),
    secUserAgent: String(r.sec_user_agent ?? ""),
  };
}

function settingsToRow(s: Settings): Row {
  return {
    budget: s.budget,
    cash_buffer_pct: s.cashBufferPct,
    max_loss_per_trade: s.maxLossPerTrade,
    max_daily_loss: s.maxDailyLoss,
    max_trades_per_day: s.maxTradesPerDay,
    min_reward_risk: s.minRewardRisk,
    entry_window_start: s.entryWindowStart,
    entry_window_end: s.entryWindowEnd,
    flat_by: s.flatBy,
    paper: s.paper,
    blocked: s.blocked,
    time_zone: s.timeZone,
    notify_email: s.notifyEmail,
    sec_user_agent: s.secUserAgent,
  };
}

function tradeFromRow(r: Row): Trade {
  return {
    id: String(r.id),
    planId: (r.plan_id as string) ?? null,
    symbol: String(r.symbol),
    setup: r.setup as Trade["setup"],
    date: String(r.date),
    qty: Number(r.qty),
    plannedEntry: num(r.planned_entry),
    stop: num(r.stop),
    target: num(r.target),
    flatBy: hhmm(r.flat_by),
    entryPrice: Number(r.entry_price),
    enteredAt: String(r.entered_at),
    exitPrice: num(r.exit_price),
    exitedAt: (r.exited_at as string) ?? null,
    exitReason: (r.exit_reason as Trade["exitReason"]) ?? null,
    resultUsd: num(r.result_usd),
    resultR: num(r.result_r),
    rulesFollowed: (r.rules_followed as boolean) ?? null,
    ruleBreaks: (r.rule_breaks as string[]) ?? [],
    lastPrice: num(r.last_price),
    lastPriceAt: (r.last_price_at as string) ?? null,
    notes: String(r.notes ?? ""),
    mood: (r.mood as string) ?? null,
    screenshotUrl: (r.screenshot_url as string) ?? null,
    paper: Boolean(r.paper),
  };
}
