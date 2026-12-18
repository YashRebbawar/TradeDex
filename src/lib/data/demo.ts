// Demo mode: sample trades held in memory, used when Supabase is not configured.
// They are made-up examples to show the screens, not anyone's account, and the
// app labels them that way. Changes last until the server restarts.

import type { AlertRule, Desk, ExitReason, OrderTicket, PlanRow, Settings, Setup, Trade, WatchItem } from "../types";
import { isTradingDay, nyTimeToDate, zonedParts } from "../market-clock";
import { resultR, resultUsd } from "../r";

export const DEFAULT_SETTINGS: Settings = {
  budget: 5000,
  cashBufferPct: 10,
  maxLossPerTrade: 50,
  maxDailyLoss: 150,
  maxTradesPerDay: 3,
  minRewardRisk: 2,
  entryWindowStart: "09:45",
  entryWindowEnd: "11:30",
  flatBy: "15:50",
  paper: true,
  blocked: [],
  timeZone: "Asia/Kolkata",
  notifyEmail: "",
  secUserAgent: "",
};

// [trading days back, symbol, setup, entry, stop, target, qty, exit, reason, entry min after 9:30, minutes held, rule breaks]
type Row = [number, string, Setup, number, number | null, number | null, number, number, ExitReason, number, number, string[]?];

const SAMPLE: Row[] = [
  [19, "AMD", "opening-range breakout", 141.2, 140.1, 143.4, 40, 140.05, "stop", 22, 18],
  [18, "XLF", "20-day breakout", 48.6, 48.1, 49.6, 90, 49.6, "target", 41, 190],
  [17, "NVDA", "opening-range breakout", 132.4, 131.6, 134.0, 55, 133.1, "flat-by", 25, 355],
  [16, "PLTR", "bull flag", 71.3, 70.5, 72.9, 55, 70.45, "stop", 63, 40],
  [15, "IBIT", "opening-range breakout", 24.9, 24.7, 25.3, 200, 25.3, "target", 21, 95],
  [14, "TSLA", "unplanned", 338.0, null, null, 10, 334.6, "manual", 70, 30, ["No stop set", "Entered outside the entry window"]],
  [13, "SMH", "reclaimed 20-day average", 252.1, 250.4, 255.5, 25, 255.5, "target", 35, 210],
  [12, "COIN", "opening-range breakout", 262.0, 260.2, 265.6, 22, 259.6, "stop", 22, 12, ["Exit below the stop: lost 1.33R"]],
  [11, "AAPL", "20-day breakout", 236.4, 235.0, 239.2, 30, 237.1, "flat-by", 45, 340],
  [9, "META", "bull flag", 598.0, 593.5, 607.0, 9, 607.0, "target", 50, 150],
  [8, "IWM", "oversold bounce", 222.3, 220.9, 225.1, 30, 220.85, "stop", 30, 75],
  [7, "AMD", "opening-range breakout", 139.0, 138.2, 140.6, 55, 140.6, "target", 24, 60],
  [6, "SOFI", "20-day breakout", 15.4, 15.1, 16.0, 150, 15.1, "stop", 38, 45],
  [5, "NVDA", "opening-range breakout", 135.5, 134.6, 137.3, 50, 137.3, "target", 21, 80],
  [4, "QQQ", "level", 521.0, 518.6, 525.8, 18, 519.9, "flat-by", 60, 330, ["Held past the flat-by time"]],
  [3, "MSTR", "opening-range breakout", 341.0, 337.5, 348.0, 12, 337.4, "stop", 23, 20],
  [2, "XLE", "reclaimed 20-day average", 88.2, 87.5, 89.6, 65, 89.0, "manual", 55, 120],
  [1, "SPY", "opening-range breakout", 604.5, 603.0, 607.5, 30, 607.5, "target", 22, 110],
];

/** The trading day `n` sessions before `fromDate`; n = 0 is the latest trading day on or before it. */
export function tradingDaysBack(fromDate: string, n: number): string {
  const [y, m, d] = fromDate.split("-").map(Number);
  let at = Date.UTC(y, m - 1, d);
  let date = fromDate;
  while (!isTradingDay(date)) {
    at -= 86400_000;
    date = new Date(at).toISOString().slice(0, 10);
  }
  for (let left = n; left > 0; ) {
    at -= 86400_000;
    date = new Date(at).toISOString().slice(0, 10);
    if (isTradingDay(date)) left--;
  }
  return date;
}

function buildTrades(now: Date): Trade[] {
  const today = zonedParts(now).date;
  const trades: Trade[] = SAMPLE.map(
    ([back, symbol, setup, entry, stop, target, qty, exit, reason, startMin, held, breaks], i) => {
      const date = tradingDaysBack(today, back);
      const enteredAt = nyTimeToDate(date, 9 * 60 + 30 + startMin);
      const exitedAt = new Date(enteredAt.getTime() + held * 60_000);
      return {
        id: `demo-${i + 1}`,
        planId: stop === null ? null : `demo-plan-${i + 1}`,
        symbol,
        setup,
        date,
        qty,
        plannedEntry: stop === null ? null : entry,
        stop,
        target,
        flatBy: stop === null ? null : "15:50",
        entryPrice: entry,
        enteredAt: enteredAt.toISOString(),
        exitPrice: exit,
        exitedAt: exitedAt.toISOString(),
        exitReason: reason,
        resultUsd: resultUsd(entry, exit, qty),
        resultR: resultR(entry, exit, stop),
        rulesFollowed: !(breaks && breaks.length),
        ruleBreaks: breaks ?? [],
        lastPrice: exit,
        lastPriceAt: exitedAt.toISOString(),
        notes: "",
        mood: null,
        screenshotUrl: null,
        reviewedAt: back >= 8 ? new Date(exitedAt.getTime() + 18 * 3600_000).toISOString() : null,
        paper: true,
      };
    },
  );

  // The plan's worked example: IBIT, entry 25.75, stop 25.57, target 26.11 (2R), 145 filled at 25.74.
  const day = tradingDaysBack(today, 0);
  const entered = nyTimeToDate(day, 9 * 60 + 52);
  const mark = new Date(Math.min(now.getTime() - 60_000, nyTimeToDate(day, 16 * 60).getTime()));
  trades.push({
    id: "demo-ibit",
    planId: "demo-plan-ibit",
    symbol: "IBIT",
    setup: "opening-range breakout",
    date: day,
    qty: 145,
    plannedEntry: 25.75,
    stop: 25.57,
    target: 26.11,
    flatBy: "15:50",
    entryPrice: 25.74,
    enteredAt: entered.toISOString(),
    exitPrice: null,
    exitedAt: null,
    exitReason: null,
    resultUsd: null,
    resultR: null,
    rulesFollowed: null,
    ruleBreaks: [],
    lastPrice: 25.86,
    lastPriceAt: (mark > entered ? mark : entered).toISOString(),
    notes: "Opening-range breakout over 25.73 on volume. Bracket order: stop 25.57, target 26.11.",
    mood: "calm",
    screenshotUrl: null,
    reviewedAt: null,
    paper: true,
  });
  return trades.sort((a, b) => b.enteredAt.localeCompare(a.enteredAt));
}

type Audit = { at: string; action: string; detail: unknown };

// Kept on globalThis so the dev server's hot reload does not wipe it.
const g = globalThis as unknown as { __deskDemo?: DemoStore };
type DemoStore = {
  settings: Settings;
  /** Changes to generated trades: notes, mood, and exits made from the Order desk. */
  patches: Map<string, Partial<Trade>>;
  /** Trades opened from the Order desk by the simulated broker. */
  extra: Trade[];
  orders: OrderTicket[];
  plans: PlanRow[];
  alerts: AlertRule[];
  audit: Audit[];
  watchlist: WatchItem[];
  /** Ids of demo news items marked seen. */
  seenNews: Set<string>;
};
export const store: DemoStore = (g.__deskDemo ??= {
  settings: { ...DEFAULT_SETTINGS },
  patches: new Map(),
  extra: [],
  orders: [],
  plans: [],
  alerts: [],
  audit: [],
  watchlist: [],
  seenNews: new Set(),
});
store.watchlist ??= [];
store.seenNews ??= new Set();

export function demoTrades(now: Date): Trade[] {
  return [...store.extra, ...buildTrades(now)]
    .map((t) => ({ ...t, ...(store.patches.get(t.id) ?? {}) }))
    .sort((a, b) => b.enteredAt.localeCompare(a.enteredAt));
}

export function demoDesk(now: Date): Desk {
  return { settings: { ...store.settings }, trades: demoTrades(now), lastSyncAt: now.toISOString(), demo: true };
}

export function demoSaveSettings(s: Settings) {
  store.settings = { ...s };
  store.audit.push({ at: new Date().toISOString(), action: "settings_change", detail: s });
}

export function demoUpdateNotes(id: string, notes: string, mood: string | null) {
  store.patches.set(id, { ...(store.patches.get(id) ?? {}), notes, mood });
}

export function demoPatchTrade(id: string, patch: Partial<Trade>) {
  const extra = store.extra.find((t) => t.id === id);
  if (extra) Object.assign(extra, patch);
  else store.patches.set(id, { ...(store.patches.get(id) ?? {}), ...patch });
}
