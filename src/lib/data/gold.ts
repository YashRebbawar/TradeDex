import "server-only";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { supabaseServer } from "../supabase/server";
import { currentUserId } from "./desk";
import { isDemo } from "./index";
import {
  GOLD_DEFAULT_WINDOWS,
  parseWindows,
  type GoldBacktest,
  type GoldFrameState,
  type GoldTimeframe,
  type GoldWindows,
} from "../gold-frames";

// Gold (XAU/USD) signals: the worker reads Twelve Data candles and writes gold_state and gold_signals;
// the browser reads them and sets only the daily credit cap and the hours for each timeframe.

export type GoldGate = { name: string; hard: boolean; ok: boolean; detail: string };
export type GoldCheck = { check: string; ok: boolean };

export type GoldState = {
  readAt: string | null;
  updatedAt: string | null;
  price: number | null;
  state: "signal" | "watching" | "neutral" | "no-trade" | "closed" | null;
  reason: string | null;
  session: string;
  trend15: string;
  support: number | null;
  resistance: number | null;
  indicators: Record<string, number | null>;
  gates: GoldGate[];
  creditsDay: string | null;
  creditsUsed: number;
  creditsCap: number;
  exhaustedUntil: string | null;
  pace: number | null;
  lastError: string | null;
  windows: GoldWindows;
  /** The latest reading of each timeframe, as the worker last made it. */
  frames: Partial<Record<GoldTimeframe, GoldFrameState>>;
  backtest: GoldBacktest | null;
};

export type GoldSignal = {
  id: string;
  timeframe: GoldTimeframe;
  candleAt: string;
  side: "buy" | "sell";
  setup: string;
  entry: number;
  stop: number;
  tp1: number;
  tp2: number;
  /** Third target of the exit ladder; null on signals from before the ladder (1R and 2R targets). */
  tp3: number | null;
  risk: number;
  confidence: "High" | "Medium" | "Low";
  checklist: GoldCheck[];
  reasoning: string;
  outcome: "open" | "tp1" | "tp2" | "tp3" | "stop" | "expired";
  outcomeAt: string | null;
  /** Result in R for the whole position, ladder included, before costs. */
  resultR: number | null;
};

/** Exit ladder: share of the position and its target in R. Matches LADDER in the worker. */
export const GOLD_LADDER = [
  { share: 0.4, r: 1.5 },
  { share: 0.3, r: 2.5 },
  { share: 0.3, r: 4 },
] as const;

export const GOLD_FREE_DAILY = 800;
export const GOLD_DEFAULT_CAP = 500;

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function stateFromRow(r: Row | null): GoldState | null {
  if (!r) return null;
  const snap = (r.snapshot as Row | null) ?? {};
  return {
    readAt: (r.read_at as string) ?? null,
    updatedAt: (r.updated_at as string) ?? null,
    price: num(r.price),
    state: (r.state as GoldState["state"]) ?? null,
    reason: (r.reason as string) ?? null,
    session: String(snap.session ?? ""),
    trend15: String(snap.trend15 ?? "unknown"),
    support: num(snap.support),
    resistance: num(snap.resistance),
    indicators: (snap.indicators as GoldState["indicators"]) ?? {},
    gates: (snap.gates as GoldGate[]) ?? [],
    creditsDay: (r.credits_day as string) ?? null,
    creditsUsed: Number(r.credits_used ?? 0),
    creditsCap: Number(r.credits_cap ?? GOLD_DEFAULT_CAP),
    exhaustedUntil: (r.exhausted_until as string) ?? null,
    pace: num(r.pace),
    lastError: (r.last_error as string) ?? null,
    windows: parseWindows(r.windows),
    frames: (r.frames as GoldState["frames"]) ?? {},
    backtest: (r.backtest as GoldBacktest | null) ?? null,
  };
}

function signalFromRow(r: Row): GoldSignal {
  return {
    id: String(r.id),
    candleAt: String(r.candle_at),
    timeframe: ((r.timeframe as GoldTimeframe) ?? "5min"),
    side: r.side as GoldSignal["side"],
    setup: String(r.setup),
    entry: Number(r.entry),
    stop: Number(r.stop),
    tp1: Number(r.tp1),
    tp2: Number(r.tp2),
    tp3: num(r.tp3),
    risk: Number(r.risk),
    confidence: r.confidence as GoldSignal["confidence"],
    checklist: (r.checklist as GoldCheck[]) ?? [],
    reasoning: String(r.reasoning ?? ""),
    outcome: r.outcome as GoldSignal["outcome"],
    outcomeAt: (r.outcome_at as string) ?? null,
    resultR: num(r.result_r),
  };
}

let demoCap = GOLD_DEFAULT_CAP;
let demoWindows: GoldWindows = { ...GOLD_DEFAULT_WINDOWS, "15min": { on: true, from: "13:30", to: "23:30" } };

/** Made-up backtest rows for the demo: the shape of the real one, not its numbers. */
function demoBacktest(now: Date): GoldBacktest {
  const hours = (rs: (number | null)[], n: number[]) =>
    rs.map((r, i) => ({ from: `${String(i * 3).padStart(2, "0")}:00`, to: `${String(((i + 1) * 3) % 24).padStart(2, "0")}:00`, n: n[i], ahead: r === null ? null : 0.4 + r / 4, r }));
  const from = new Date(now.getTime() - 226 * 86_400_000).toISOString();
  const to = now.toISOString();
  return {
    at: to,
    cost: 1,
    frames: {
      "5min": { n: 969, ahead: 0.39, r0: -0.05, r: -0.24, from, to, hours: hours([-0.31, -0.28, -0.22, -0.35, -0.12, -0.02, -0.19, -0.26], [88, 95, 110, 102, 131, 150, 160, 133]) },
      "15min": { n: 284, ahead: 0.41, r0: 0.02, r: -0.08, from, to, hours: hours([-0.2, -0.15, null, -0.11, 0.04, 0.09, -0.05, -0.18], [22, 30, 0, 31, 44, 58, 57, 42]) },
      "1h": { n: 61, ahead: 0.43, r0: 0.06, r: 0.01, from, to, hours: hours([null, -0.3, 0.1, -0.2, 0.12, 0.18, -0.06, null], [0, 6, 5, 7, 12, 16, 15, 0]) },
    },
  };
}

function demoGold(now: Date): { state: GoldState; signals: GoldSignal[] } {
  const t = (min: number) => new Date(Math.floor(now.getTime() / 300_000) * 300_000 - min * 60_000).toISOString();
  const sig = (i: number, side: "buy" | "sell", setup: string, entry: number, risk: number, outcome: GoldSignal["outcome"], confidence: GoldSignal["confidence"] = "Medium"): GoldSignal => {
    const s = side === "buy" ? 1 : -1;
    return {
      id: `demo-gold-${i}`, candleAt: t(40 + i * 95), timeframe: i === 1 ? "15min" : "5min", side, setup, entry, stop: entry - s * risk,
      tp1: entry + s * 1.5 * risk, tp2: entry + s * 2.5 * risk, tp3: entry + s * 4 * risk, risk,
      confidence, outcome, outcomeAt: outcome === "open" ? null : t(20 + i * 95),
      resultR: { open: null, tp1: 0.6, tp2: 1.8, tp3: 2.55, stop: -1, expired: 0 }[outcome],
      checklist: [
        { check: "Price at a clear level", ok: true }, { check: "5-minute ATR at most 8", ok: true }, { check: "Candle confirms", ok: true },
        { check: "15-minute trend agrees", ok: true }, { check: "Stop behind structure", ok: true }, { check: "Momentum not stretched against it", ok: confidence === "High" },
      ],
      reasoning: `${setup} on the 5-minute chart. Demo data, made up.`,
    };
  };
  return {
    state: {
      readAt: t(0), updatedAt: t(0), price: 3647.72, state: "watching",
      reason: "price 3647.72 is within 2 points of 3645.90: waiting for a rejection candle",
      session: "London", trend15: "down", support: 3645.9, resistance: 3653.4,
      indicators: { atr5: 3.21, atr15: 6.07, rsi5: 39.8, rsi15: 32.6, stoch5: 27.1, cci5: -47.2, ema20_5: 3650.58, ema20_15: 3657.23 },
      gates: [
        { name: "5-minute ATR at most 8", hard: true, ok: true, detail: "ATR 3.21" },
        { name: "15-minute ATR at most 20", hard: true, ok: true, detail: "ATR 6.07" },
        { name: "Outside rollover (21:00-22:00 UTC)", hard: true, ok: true, detail: "stop hunts are common in the rollover hour" },
        { name: "Outside top US releases", hard: true, ok: true, detail: "next: CPI (Consumer Price Index) at 08:30 ET, entries stop 08:15-08:45 ET" },
        { name: "Fresh candles", hard: true, ok: true, detail: "last 5-minute close just now" },
        { name: "Spread not likely wide", hard: true, ok: true, detail: "estimated from the time of day and the last candle: the free data has no bid and ask" },
        { name: "Liquid session", hard: false, ok: true, detail: "London session" },
      ],
      creditsDay: now.toISOString().slice(0, 10), creditsUsed: 142, creditsCap: demoCap, exhaustedUntil: null, pace: 1, lastError: null,
      windows: demoWindows,
      frames: {
        "5min": { at: t(0), state: "watching", reason: "price 3647.72 is within 2 points of 3645.90: waiting for a rejection candle", price: 3647.72, trend: "down", support: 3645.9, resistance: 3653.4, atr: 3.21 },
        "15min": { at: t(5), state: "neutral", reason: "no clear level within 3.5 points", price: 3648.1, trend: "down", support: 3641.2, resistance: 3659.8, atr: 5.9 },
        "1h": { at: t(45), state: "neutral", reason: "Price is between levels: the skill's default is no trade", price: 3651.3, trend: "flat", support: 3630.5, resistance: 3672, atr: 11.4 },
      },
      backtest: demoBacktest(now),
    },
    signals: [
      sig(0, "sell", "Resistance rejection", 3662.4, 5, "open", "High"),
      sig(1, "sell", "Stop-hunt reversal", 3671.1, 6.8, "tp2"),
      sig(2, "buy", "Support bounce", 3684.0, 5, "stop", "Low"),
      sig(3, "sell", "Resistance rejection", 3690.6, 5.4, "tp1"),
    ],
  };
}

export async function getGold(now: Date): Promise<{ state: GoldState | null; signals: GoldSignal[]; demo: boolean }> {
  if (isDemo()) return { ...demoGold(now), demo: true };
  const db = await supabaseServer();
  const [state, signals] = await Promise.all([
    db.from("gold_state").select("*").maybeSingle(),
    db.from("gold_signals").select("*").order("candle_at", { ascending: false }).limit(100),
  ]);
  if (state.error) throw new Error(state.error.message);
  if (signals.error) throw new Error(signals.error.message);
  return { state: stateFromRow(state.data), signals: (signals.data ?? []).map(signalFromRow), demo: false };
}

export async function setGoldWindows(w: GoldWindows): Promise<void> {
  if (isDemo()) {
    demoWindows = w;
    return;
  }
  const db = await supabaseServer();
  const userId = await currentUserId();
  const up = await db.from("gold_state").update({ windows: w }).eq("user_id", userId).select("user_id");
  if (up.error) throw new Error(up.error.message);
  if (!up.data?.length) {
    const ins = await db.from("gold_state").insert({ user_id: userId, windows: w });
    if (ins.error) throw new Error(ins.error.message);
  }
}

export async function setGoldCap(cap: number): Promise<void> {
  if (isDemo()) {
    demoCap = cap;
    return;
  }
  const db = await supabaseServer();
  const userId = await currentUserId();
  const up = await db.from("gold_state").update({ credits_cap: cap }).eq("user_id", userId).select("user_id");
  if (up.error) throw new Error(up.error.message);
  if (!up.data?.length) {
    const ins = await db.from("gold_state").insert({ user_id: userId, credits_cap: cap });
    if (ins.error) throw new Error(ins.error.message);
  }
}

export type PaperTrade = {
  id: string;
  signalId?: string;
  timeframe?: GoldTimeframe;
  side: "buy" | "sell";
  setup: string;
  openedAt: string;
  entry: number;
  spread: number;
  lots: number;
  riskUsd: number;
  status: "open" | "closed";
  closedAt: string | null;
  result: GoldSignal["outcome"] | null;
  r: number | null;
  pnlUsd: number | null;
  mae: number | null;
  mfe: number | null;
  minutes: number | null;
  context: { session?: string; ist_block?: string; trend?: string; with_trend?: boolean; confidence?: string };
  tags: string[];
  wentWell: string | null;
  wentWrong: string | null;
  learned: string | null;
  lessonBy: "rules" | "claude" | null;
};
export type RuleChange = { id: string; madeAt: string; reason: string; status: "active" | "reverted"; rule: Record<string, unknown> };
export type PaperGroup = { n: number; win: number; pnl: number; r: number };
export type Paper = { start: number; trades: PaperTrade[]; changes: RuleChange[]; groups: Record<string, Record<string, PaperGroup>> };

export const PAPER_START = 100;

function paperFromRow(r: Row): PaperTrade {
  return {
    id: String(r.id), signalId: String(r.signal_id), timeframe: (r.timeframe as GoldTimeframe) ?? "5min", side: r.side as PaperTrade["side"], setup: String(r.setup), openedAt: String(r.opened_at),
    entry: Number(r.entry), spread: Number(r.spread), lots: Number(r.lots), riskUsd: Number(r.risk_usd),
    status: r.status as PaperTrade["status"], closedAt: (r.closed_at as string) ?? null, result: (r.result as PaperTrade["result"]) ?? null,
    r: num(r.r), pnlUsd: num(r.pnl_usd), mae: num(r.mae), mfe: num(r.mfe), minutes: num(r.minutes),
    context: (r.context as PaperTrade["context"]) ?? {}, tags: (r.tags as string[]) ?? [],
    wentWell: (r.went_well as string) ?? null, wentWrong: (r.went_wrong as string) ?? null, learned: (r.learned as string) ?? null,
    lessonBy: (r.lesson_by as PaperTrade["lessonBy"]) ?? null,
  };
}

function demoPaper(now: Date): Paper {
  const t = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const base = { lots: 0.01, spread: 0.22, tags: [] as string[], lessonBy: "claude" as const };
  const trades: PaperTrade[] = [
    { ...base, id: "p0", side: "sell", setup: "Resistance rejection", openedAt: t(0.5), entry: 3662.4, riskUsd: 5.22, status: "open", closedAt: null, result: null, r: null, pnlUsd: null, mae: null, mfe: null, minutes: null, context: { session: "London-New York overlap", ist_block: "18:00-21:00", trend: "down", with_trend: true }, wentWell: null, wentWrong: null, learned: null, lessonBy: null },
    { ...base, id: "p1", signalId: "demo-gold-1", side: "sell", setup: "Stop-hunt reversal", openedAt: t(5), entry: 3671.1, riskUsd: 7.02, status: "closed", closedAt: t(4.2), result: "tp2", r: 1.8, pnlUsd: 12.02, mae: 1.1, mfe: 17.4, minutes: 48, context: { session: "London", ist_block: "15:00-18:00", trend: "down", with_trend: true }, tags: ["clean_entry"], wentWell: "Reached the second target in 48 minutes for +$12.02. Clean entry: only 1.1 points against.", wentWrong: "The last 30% gave back 3 points before the stop at the first target.", learned: "Stop-hunt reversals with the trend in London are 3 for 3 so far (+$27): too few to call yet." },
    { ...base, id: "p2", signalId: "demo-gold-2", side: "buy", setup: "Support bounce", openedAt: t(26), entry: 3684, riskUsd: 5.32, spread: 0.32, status: "closed", closedAt: t(25.8), result: "stop", r: -1, pnlUsd: -5.32, mae: 5.6, mfe: 0.8, minutes: 10, context: { session: "Asian", ist_block: "03:00-06:00", trend: "up", with_trend: true }, tags: ["wrong_direction", "quick_stop", "asia"], wentWell: "It was with the 15-minute trend, so the setup followed the rules.", wentWrong: "Price never moved its way (best +0.8) and the stop went in 10 minutes. The Asian spread ($0.32) added $0.32.", learned: "Support bounces in the Asian hours: 4 of 11 ahead, -$19 so far. 19 more trades and the review can judge a block." },
    { ...base, id: "p3", signalId: "demo-gold-3", side: "sell", setup: "Resistance rejection", openedAt: t(29), entry: 3690.6, riskUsd: 5.62, status: "closed", closedAt: t(28.1), result: "tp1", r: 0.6, pnlUsd: 3.02, mae: 2.4, mfe: 9.1, minutes: 55, context: { session: "London-New York overlap", ist_block: "18:00-21:00", trend: "down", with_trend: true }, tags: [], wentWell: "Reached the first target; moving the stop to entry kept +$3.02.", wentWrong: "It stalled 0.6 points short of the second target.", learned: "Worked as the rules expect." },
  ];
  return {
    start: PAPER_START,
    trades,
    changes: [],
    groups: {
      setup: { "Resistance rejection": { n: 14, win: 0.5, pnl: 9.4, r: 0.11 }, "Support bounce": { n: 12, win: 0.33, pnl: -21.6, r: -0.32 }, "Stop-hunt reversal": { n: 3, win: 1, pnl: 27.1, r: 1.4 } },
      ist_block: { "03:00-06:00": { n: 7, win: 0.29, pnl: -14.2, r: -0.36 }, "15:00-18:00": { n: 9, win: 0.56, pnl: 11.8, r: 0.24 }, "18:00-21:00": { n: 13, win: 0.46, pnl: 7.9, r: 0.11 } },
    },
  };
}

export async function getPaper(now: Date): Promise<Paper> {
  if (isDemo()) return demoPaper(now);
  const db = await supabaseServer();
  const [trades, changes, state] = await Promise.all([
    db.from("gold_paper_trades").select("*").order("opened_at", { ascending: false }).limit(200),
    db.from("gold_rule_changes").select("id, made_at, reason, status, rule").order("made_at", { ascending: false }).limit(20),
    db.from("gold_state").select("learning, paper").maybeSingle(),
  ]);
  if (trades.error) throw new Error(trades.error.message);
  if (changes.error) throw new Error(changes.error.message);
  if (state.error) throw new Error(state.error.message);
  const learning = (state.data?.learning as { groups?: Paper["groups"] } | null) ?? null;
  return {
    start: Number((state.data?.paper as { start?: number } | null)?.start ?? PAPER_START),
    trades: (trades.data ?? []).map(paperFromRow),
    changes: (changes.data ?? []).map((c) => ({ id: String(c.id), madeAt: String(c.made_at), reason: String(c.reason), status: c.status as RuleChange["status"], rule: (c.rule as Record<string, unknown>) ?? {} })),
    groups: learning?.groups ?? {},
  };
}

export type Mt5Status = {
  at: string;
  connected: boolean;
  demo?: boolean;
  company?: string;
  server?: string;
  login?: number;
  currency?: string;
  balance?: number;
  equity?: number;
  symbol?: string;
  bid?: number;
  ask?: number;
  error: string | null;
  paused?: string | null;
  /** True when balance and equity were read from MT5 for this page view, not from the worker's last save. */
  live?: boolean;
};
export type Mt5Trade = {
  id: string;
  /** The gold signal it came from. */
  signalId?: string;
  timeframe?: GoldTimeframe | "4h";
  createdAt: string;
  status: "open" | "closed" | "skipped" | "failed";
  note: string;
  side: "buy" | "sell";
  lots: number | null;
  wanted: number;
  entry: number | null;
  spread: number | null;
  sl: number | null;
  tp: number | null;
  stage: number;
  openedAt: string | null;
  closedAt: string | null;
  exit: number | null;
  profit: number | null;
  closedBy: "stop" | "target" | "time" | "you" | "broker" | null;
};
export type Mt5 = { on: boolean; closing: boolean; status: Mt5Status | null; trades: Mt5Trade[] };

let demoMt5On = false;

export function mt5FromRow(r: Row): Mt5Trade {
  return {
    id: String(r.id), signalId: String(r.signal_id), timeframe: (r.timeframe as GoldTimeframe) ?? "5min", createdAt: String(r.created_at), status: r.status as Mt5Trade["status"], note: String(r.note ?? ""),
    side: r.side as Mt5Trade["side"], lots: num(r.lots), wanted: Number(r.wanted), entry: num(r.entry), spread: num(r.spread),
    sl: num(r.sl), tp: num(r.tp), stage: Number(r.stage ?? 0), openedAt: (r.opened_at as string) ?? null, closedAt: (r.closed_at as string) ?? null,
    exit: num(r.exit), profit: num(r.profit), closedBy: (r.closed_by as Mt5Trade["closedBy"]) ?? null,
  };
}

function demoMt5(now: Date): Mt5 {
  const t = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const base = { lots: 0.01, stage: 0, note: "", sl: null, tp: null, exit: null, profit: null, closedBy: null, closedAt: null };
  return {
    on: demoMt5On,
    closing: false,
    status: { at: now.toISOString(), connected: true, demo: true, company: "Sample Broker Ltd", server: "Sample-MT5Trial", login: 12345678, currency: "USD", balance: 104.18, equity: 103.9, symbol: "XAUUSDm", bid: 3662.1, ask: 3662.3, error: null, paused: null },
    trades: [
      { ...base, id: "m0", signalId: "demo-gold-0", createdAt: t(0.5), status: "open", side: "sell", wanted: 3662.4, entry: 3662.2, spread: 0.2, sl: 3667.4, tp: 3647.4, openedAt: t(0.5) },
      { ...base, id: "m1", createdAt: t(5), status: "closed", side: "sell", wanted: 3671.1, entry: 3670.9, spread: 0.24, stage: 2, openedAt: t(5), closedAt: t(4.2), exit: 3665.2, profit: 5.7, closedBy: "stop", note: "Hit the stop." },
      { ...base, id: "m2", signalId: "demo-gold-2", createdAt: t(26), status: "skipped", side: "buy", wanted: 3684, entry: null, spread: null, openedAt: null, note: "Spread was $0.95, above the $0.80 limit." },
    ],
  };
}

export async function getMt5(now: Date): Promise<Mt5> {
  if (isDemo()) return demoMt5(now);
  const db = await supabaseServer();
  const [trades, state] = await Promise.all([
    db.from("gold_mt5_trades").select("*").order("created_at", { ascending: false }).limit(100),
    db.from("gold_state").select("mt5_on, mt5_close_all, mt5_status").maybeSingle(),
  ]);
  if (trades.error) throw new Error(trades.error.message);
  if (state.error) throw new Error(state.error.message);
  return {
    on: Boolean(state.data?.mt5_on),
    closing: Boolean(state.data?.mt5_close_all),
    status: await liveMt5Status((state.data?.mt5_status as Mt5Status | null) ?? null, now),
    trades: (trades.data ?? []).map(mt5FromRow),
  };
}

/** What MT5 did with each signal, newest first, without asking the bridge for a live balance. */
export async function getMt5Trades(now: Date): Promise<Mt5Trade[]> {
  if (isDemo()) return demoMt5(now).trades;
  const db = await supabaseServer();
  const { data, error } = await db.from("gold_mt5_trades").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []).map(mt5FromRow);
}

/** Balance and equity straight from the MT5 bridge on this machine, so the page matches the broker's app;
 *  the worker's last save stands when the bridge does not answer within 3 seconds. */
export async function liveMt5Status(saved: Mt5Status | null, now: Date): Promise<Mt5Status | null> {
  try {
    const token = (await readFile(process.env.MT5_BRIDGE_TOKEN_FILE ?? join(homedir(), "desk-config", "mt5.token"), "utf8")).trim();
    const res = await fetch("http://127.0.0.1:18812/status", { method: "POST", headers: { "X-Token": token }, signal: AbortSignal.timeout(3000), cache: "no-store" });
    if (!res.ok) return saved;
    const d = (await res.json()) as Partial<Mt5Status>;
    if (typeof d.balance !== "number" || typeof d.equity !== "number" || !d.demo) return saved;
    // The connection line and the switch still go by the worker's own last check (saved.at), not by this read.
    return { ...(saved ?? { at: now.toISOString(), connected: false, error: null }), demo: true, currency: d.currency ?? saved?.currency, balance: d.balance, equity: d.equity, live: true };
  } catch {
    return saved;
  }
}

/** The user's switches. Turning on is refused unless the worker last saw a connected demo account. */
export async function setMt5(change: { on?: boolean; closeAll?: boolean }): Promise<void> {
  if (isDemo()) {
    if (change.on !== undefined) demoMt5On = change.on;
    if (change.closeAll) demoMt5On = false;
    return;
  }
  const db = await supabaseServer();
  const userId = await currentUserId();
  const row: Record<string, boolean> = {};
  if (change.on !== undefined) row.mt5_on = change.on;
  if (change.closeAll) Object.assign(row, { mt5_on: false, mt5_close_all: true });
  const up = await db.from("gold_state").update(row).eq("user_id", userId).select("user_id");
  if (up.error) throw new Error(up.error.message);
  if (!up.data?.length) {
    const ins = await db.from("gold_state").insert({ user_id: userId, ...row });
    if (ins.error) throw new Error(ins.error.message);
  }
}
