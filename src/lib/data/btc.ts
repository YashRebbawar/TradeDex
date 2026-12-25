import "server-only";
import { supabaseServer } from "../supabase/server";
import { signedInUserId } from "./desk";
import { isDemo } from "./index";
import { liveMt5Status, mt5FromRow, type Mt5, type Mt5Status } from "./gold";
import { isBtcTimeframe, type BtcSignal, type BtcTimeframe } from "../btc";

// Bitcoin signals: the worker reads the MT5 broker's candles and writes btc_state, btc_signals and btc_mt5_trades;
// the browser reads them and sets only the switches.

export type BtcView = { state: "waiting" | "watching" | "signal"; reason: string; at?: string; trend?: "up" | "down" | "flat"; adx?: number; atr?: number; high?: number; low?: number };
export type BtcMood = { score: number; label: string; above50: boolean; above200: boolean; drop: number; month: number };
export type BtcState = {
  updatedAt: string;
  readAt: string | null;
  price: number | null;
  spread: number | null;
  frames: Partial<Record<BtcTimeframe, BtcView>>;
  mood: BtcMood | null;
  lastError: string | null;
  tradeFrames: BtcTimeframe[];
};
export type Btc = { state: BtcState | null; signals: BtcSignal[]; mt5: Mt5; demo: boolean };

type Row = Record<string, unknown>;
const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));

function signalFromRow(r: Row): BtcSignal {
  return {
    id: String(r.id), createdAt: String(r.created_at), candleAt: String(r.candle_at), timeframe: r.timeframe as BtcTimeframe, side: r.side as BtcSignal["side"],
    entry: Number(r.entry), stop: Number(r.stop), tp: [Number(r.tp1), Number(r.tp2), Number(r.tp3)], risk: Number(r.risk), spread: Number(r.spread),
    reasoning: String(r.reasoning ?? ""), outcome: r.outcome as BtcSignal["outcome"], outcomeAt: (r.outcome_at as string) ?? null,
    resultR: num(r.result_r), pnlUsd: num(r.pnl_usd), pattern: (r.pattern as string) ?? null, lesson: (r.lesson as string) ?? null,
  };
}

const demo: { on: boolean; frames: BtcTimeframe[] } = { on: true, frames: ["5min", "1h"] };

function demoBtc(now: Date): Btc {
  const t = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const sig = (id: string, h: number, timeframe: BtcTimeframe, side: "buy" | "sell", entry: number, risk: number, o: Partial<BtcSignal> = {}): BtcSignal => {
    const s = side === "buy" ? 1 : -1;
    return {
      id, createdAt: t(h), candleAt: t(h + 0.1), timeframe, side, entry, stop: entry - s * risk, tp: [entry + s * 1.5 * risk, entry + s * 2.5 * risk, entry + s * 4 * risk], risk, spread: 12,
      reasoning: "The candle closed above the highest price of the last 20 candles, and the higher trend is up (ADX 31). Stop 2 ATR away.",
      outcome: "open", outcomeAt: null, resultR: null, pnlUsd: null, pattern: null, lesson: null, ...o,
    };
  };
  const base = { lots: 0.01, stage: 0, note: "", sl: null, tp: null, exit: null, profit: null, closedBy: null, closedAt: null, spread: 12 };
  return {
    demo: true,
    state: {
      updatedAt: now.toISOString(), readAt: now.toISOString(), price: 49780.5, spread: 12, lastError: null, tradeFrames: demo.frames,
      mood: { score: 58, label: "Mixed", above50: true, above200: false, drop: -0.31, month: 0.09 },
      frames: {
        "5min": { state: "watching", trend: "up", adx: 19, atr: 116, high: 49813, low: 49600, reason: "The 15-minute trend is up. Waiting for a close above 49,813." },
        "15min": { state: "watching", trend: "flat", adx: 17, atr: 171, high: 49813, low: 49178, reason: "The 1-hour trend is flat. No clear direction, so no trade." },
        "1h": { state: "signal", trend: "up", adx: 31, atr: 395, high: 49924, low: 48165, reason: "Closed above 49,622 with the 4-hour trend." },
        "4h": { state: "watching", trend: "up", adx: 28, atr: 810, high: 49924, low: 45100, reason: "The daily trend is up. Waiting for a close above 49,924." },
      },
    },
    signals: [
      sig("b0", 1.8, "1h", "buy", 49670, 790),
      sig("b1", 6, "5min", "buy", 49320, 230, { outcome: "stop", outcomeAt: t(5.5), resultR: -1, pnlUsd: -2.42, pattern: "False breakout", lesson: "This 5-minute buy never got going: price turned straight back after breaking out." }),
      sig("b2", 20, "15min", "buy", 48460, 340, { outcome: "tp2", outcomeAt: t(16), resultR: 1.8, pnlUsd: 5.88, pattern: "Breakout worked", lesson: "This 15-minute buy followed through to its second target and closed at +1.80x its risk." }),
    ],
    mt5: {
      on: demo.on, closing: false,
      status: { at: now.toISOString(), connected: true, demo: true, company: "Sample Broker Ltd", server: "Sample-MT5Trial", currency: "USD", balance: 391.87, equity: 393.01, symbol: "BTCUSDm", bid: 49774, ask: 49786, error: null, paused: null },
      trades: [
        { ...base, id: "x0", signalId: "b0", timeframe: "1h", createdAt: t(1.8), status: "open", side: "buy", wanted: 49670, entry: 49676, sl: 48880, tp: 52830, openedAt: t(1.8) },
        { ...base, id: "x1", signalId: "b1", timeframe: "5min", createdAt: t(6), status: "closed", side: "buy", wanted: 49320, entry: 49328, openedAt: t(6), closedAt: t(5.5), exit: 49090, profit: -2.38, closedBy: "stop" },
        { ...base, id: "x2", signalId: "b2", timeframe: "15min", createdAt: t(20), status: "skipped", side: "buy", wanted: 48460, entry: null, spread: null, openedAt: null, note: "15-minute trades are switched off: signal only." },
      ],
    },
  };
}

export async function getBtc(now: Date): Promise<Btc> {
  if (isDemo()) return demoBtc(now);
  const db = await supabaseServer();
  const [state, signals, trades] = await Promise.all([
    db.from("btc_state").select("*").maybeSingle(),
    db.from("btc_signals").select("*").order("created_at", { ascending: false }).limit(300),
    db.from("btc_mt5_trades").select("*").order("created_at", { ascending: false }).limit(100),
  ]);
  for (const r of [state, signals, trades]) if (r.error) throw new Error(r.error.message);
  const s = state.data as Row | null;
  return {
    demo: false,
    state: s && {
      updatedAt: String(s.updated_at), readAt: (s.read_at as string) ?? null, price: num(s.price), spread: num(s.spread), frames: (s.frames as BtcState["frames"]) ?? {},
      mood: (s.mood as BtcMood | null) ?? null, lastError: (s.last_error as string) ?? null, tradeFrames: ((s.trade_frames as unknown[]) ?? []).filter(isBtcTimeframe),
    },
    signals: ((signals.data ?? []) as Row[]).map(signalFromRow),
    mt5: {
      on: Boolean(s?.mt5_on), closing: Boolean(s?.mt5_close_all), status: await liveMt5Status((s?.mt5_status as Mt5Status | null) ?? null, now),
      trades: ((trades.data ?? []) as Row[]).map(mt5FromRow),
    },
  };
}

/** The user's switches. The worker makes the row, so there is nothing to set before it has seen MT5. */
export async function setBtc(change: { on?: boolean; closeAll?: boolean; frames?: BtcTimeframe[] }): Promise<void> {
  if (isDemo()) {
    if (change.on !== undefined) demo.on = change.on;
    if (change.closeAll) demo.on = false;
    if (change.frames) demo.frames = change.frames;
    return;
  }
  const db = await supabaseServer();
  const row = {
    ...(change.on !== undefined && { mt5_on: change.on }),
    ...(change.closeAll && { mt5_on: false, mt5_close_all: true }),
    ...(change.frames && { trade_frames: change.frames }),
  };
  const { data, error } = await db.from("btc_state").update(row).eq("user_id", await signedInUserId()).select("user_id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("The worker has not started reading Bitcoin yet. Try again in a few minutes.");
}
