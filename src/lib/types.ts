// Shapes of the rows the app reads. They mirror supabase/migrations/0001_schema.sql.

export type Setup =
  | "opening-range breakout"
  | "20-day breakout"
  | "bull flag"
  | "reclaimed 20-day average"
  | "oversold bounce"
  | "level"
  | "untagged"
  | "unplanned";

export type ExitReason = "target" | "stop" | "flat-by" | "manual";

export type Settings = {
  budget: number;
  cashBufferPct: number;
  maxLossPerTrade: number;
  maxDailyLoss: number;
  maxTradesPerDay: number;
  minRewardRisk: number;
  /** New York time, "HH:MM". */
  entryWindowStart: string;
  entryWindowEnd: string;
  flatBy: string;
  paper: boolean;
  blocked: string[];
  timeZone: string;
  notifyEmail: string;
  secUserAgent: string;
};

export type Trade = {
  id: string;
  planId: string | null;
  symbol: string;
  setup: Setup;
  /** Trading day in New York, "YYYY-MM-DD". */
  date: string;
  qty: number;
  plannedEntry: number | null;
  stop: number | null;
  target: number | null;
  flatBy: string | null;
  entryPrice: number;
  enteredAt: string;
  exitPrice: number | null;
  exitedAt: string | null;
  exitReason: ExitReason | null;
  /** Null while the trade is open. */
  resultUsd: number | null;
  /** Null while open, and for a trade with no stop (its risk is unknown). */
  resultR: number | null;
  rulesFollowed: boolean | null;
  ruleBreaks: string[];
  lastPrice: number | null;
  lastPriceAt: string | null;
  notes: string;
  mood: string | null;
  screenshotUrl: string | null;
  paper: boolean;
};

export type Desk = {
  settings: Settings;
  trades: Trade[];
  /** When the worker last synced fills from the broker. */
  lastSyncAt: string | null;
  demo: boolean;
};
