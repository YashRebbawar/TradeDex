// Gold signal timeframes and the IST hours the user wants signals in. Mirrors FRAMES and in_window in
// worker/desk_worker/gold.py; the worker is the one that applies them.

export const GOLD_TIMEFRAMES = ["5min", "15min", "1h"] as const;
export type GoldTimeframe = (typeof GOLD_TIMEFRAMES)[number];

export const GOLD_FRAME: Record<GoldTimeframe, { label: string; minutes: number; atrMax: number; filter: string; risk: string; life: string }> = {
  "5min": { label: "5-minute", minutes: 5, atrMax: 8, filter: "15-minute", risk: "5 to 8", life: "4 hours" },
  "15min": { label: "15-minute", minutes: 15, atrMax: 14, filter: "1-hour", risk: "9 to 14", life: "12 hours" },
  "1h": { label: "1-hour", minutes: 60, atrMax: 28, filter: "4-hour", risk: "18 to 28", life: "48 hours" },
};

export type GoldWindow = { on: boolean; from: string; to: string };
export type GoldWindows = Record<GoldTimeframe, GoldWindow>;

export const GOLD_DEFAULT_WINDOWS: GoldWindows = {
  "5min": { on: true, from: "00:00", to: "00:00" },
  "15min": { on: false, from: "00:00", to: "00:00" },
  "1h": { on: false, from: "00:00", to: "00:00" },
};

export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The saved hours, with the defaults for anything missing or malformed (as the worker reads them). */
export function parseWindows(raw: unknown): GoldWindows {
  const out = structuredClone(GOLD_DEFAULT_WINDOWS);
  if (!raw || typeof raw !== "object") return out;
  for (const tf of GOLD_TIMEFRAMES) {
    const v = (raw as Record<string, unknown>)[tf];
    if (!v || typeof v !== "object") continue;
    const w = v as Record<string, unknown>;
    const ok = typeof w.from === "string" && typeof w.to === "string" && HHMM.test(w.from) && HHMM.test(w.to);
    out[tf] = { on: Boolean(w.on), from: ok ? (w.from as string) : "00:00", to: ok ? (w.to as string) : "00:00" };
  }
  return out;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Minutes past IST midnight. IST has no daylight saving, so a fixed offset is exact. */
export function istMinutes(at: Date): number {
  return Math.floor((at.getTime() / 60_000 + 330) % 1440 + 1440) % 1440;
}

/** From inclusive, to exclusive; a range that ends before it starts runs past midnight; equal ends mean all day. */
export function inWindow(at: Date, w: GoldWindow): boolean {
  if (!w.on) return false;
  const a = minutes(w.from);
  const b = minutes(w.to);
  if (a === b) return true;
  const m = istMinutes(at);
  return a < b ? a <= m && m < b : m >= a || m < b;
}

export function windowText(w: GoldWindow): string {
  if (!w.on) return "off";
  return w.from === w.to ? "all day" : `${w.from}-${w.to} IST`;
}

/** Share of an IST block [from, to) that the window covers, 0 to 1, for marking the chosen hours. */
export function blockCover(w: GoldWindow, from: string, to: string): number {
  if (!w.on) return 0;
  const a = minutes(from);
  const b = minutes(to) || 1440;
  let n = 0;
  for (let m = a; m < b; m += 15) if (inWindow(new Date(Date.UTC(2026, 0, 1, 0, m - 330)), w)) n++;
  return n / ((b - a) / 15);
}

export type GoldFrameState = { at: string; state: string; reason: string; price: number | null; trend: string; support?: number | null; resistance?: number | null; atr?: number | null };

export type GoldBacktestHours = { from: string; to: string; n: number; ahead: number | null; r: number | null };
export type GoldBacktestFrame = {
  n: number;
  ahead: number | null;
  /** Average R a trade before costs. */
  r0: number | null;
  /** Average R a trade after `cost` points. */
  r: number | null;
  from: string;
  to: string;
  hours: GoldBacktestHours[];
};
export type GoldBacktest = { at: string; cost: number; frames: Partial<Record<GoldTimeframe, GoldBacktestFrame>> };
