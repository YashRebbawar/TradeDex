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
  /** When you reviewed the trade in the Journal; reviewed paper trades count toward the live gate. */
  reviewedAt: string | null;
  paper: boolean;
};

export type Desk = {
  settings: Settings;
  trades: Trade[];
  /** When the worker last synced fills from the broker. */
  lastSyncAt: string | null;
  demo: boolean;
};

export type OrderStatus =
  | "waiting" // ticket made, waiting for approval
  | "rejected" // the user said no
  | "expired" // not approved on its day
  | "submitting" // approved, being sent
  | "submitted" // the broker accepted it
  | "filled"
  | "canceled"
  | "failed"; // the broker refused it, or sending failed

export type OrderTicket = {
  id: string;
  planId: string | null;
  kind: "entry" | "flatten" | "cancel";
  symbol: string;
  fingerprint: string;
  payload: import("./desk/risk").Ticket;
  riskVerdict: "PASS" | "BLOCK" | null;
  riskReasons: string[];
  checkedAt: string | null;
  approvedAt: string | null;
  brokerOrderId: string | null;
  brokerStatus: string | null;
  legs: { id: string; type: string; status: string; price: number | null }[];
  status: OrderStatus;
  error: string | null;
  paper: boolean;
  createdAt: string;
};

export type PlanRow = {
  id: string;
  symbol: string;
  date: string;
  setup: string;
  entry: number;
  orHigh: number | null;
  orLow: number | null;
  stop: number;
  stopRule: string;
  target: number;
  targetR: number | null;
  flatBy: string;
  status: string;
  /** Replay odds saved when the plan was sent (see lib/desk/replay.ts), or why there are none. */
  replay: import("./desk/replay").Replay | import("./desk/replay").ReplayError | null;
  createdAt: string;
};

export type AlertType = "above" | "below" | "stop" | "target" | "pct-move" | "time" | "flat-by" | "opening-bell";

export type AlertRule = {
  id: string;
  type: AlertType;
  symbol: string | null;
  level: number | null;
  time: string | null;
  date: string | null;
  planId: string | null;
  note: string;
  firedAt: string | null;
  channel: "push" | "email";
  createdAt: string;
};

export type WatchItem = {
  id: string;
  symbol: string;
  source: "scanner" | "manual";
  setupTag: string | null;
  addedAt: string;
  /** Typed in by the user; the Planner warns when it is today. */
  nextEarnings: string | null;
  note: string;
};

export type NewsItem = {
  id: string;
  symbol: string;
  source: string;
  kind: "headline" | "filing";
  form: string | null;
  important: boolean;
  title: string;
  summary: string;
  url: string;
  tags: string[];
  touches: string[];
  publishedAt: string;
  seen: boolean;
};

export type ScanHit = {
  symbol: string;
  name: string;
  sector: string;
  setups: string[];
  price: number;
  volume: number;
  // daily scan
  closeDate?: string;
  rsi?: number | null;
  high20?: number;
  ma20?: number;
  // opening-range scan
  at?: string;
  barStart?: string;
  orHigh?: number;
  orLow?: number;
  pctOver?: number;
  volRatio?: number | null;
};

export type ScanRun = {
  id: string;
  type: "daily" | "orb";
  tradingDate: string;
  asOf: string;
  startedAt: string | null;
  finishedAt: string | null;
  requested: number;
  /** Names whose bars came back and were checked. */
  scanned: number;
  /** Charts that passed the data and liquidity checks. */
  usable: number;
  failed: number;
  cutoff: string | null;
  hits: ScanHit[];
  note: string | null;
};
