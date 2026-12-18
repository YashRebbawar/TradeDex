import "server-only";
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
        "5min": { at: t(0), state: "watching", reason: "price 3647.72 is within 2 points of 3645.90: waiting for a rejection candle", price: 3647.72, trend: "down" },
        "15min": { at: t(5), state: "neutral", reason: "no clear level within 3.5 points", price: 3648.1, trend: "down" },
        "1h": { at: t(45), state: "neutral", reason: "4-hour trend is sideways: no trend to trade with", price: 3651.3, trend: "sideways" },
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
