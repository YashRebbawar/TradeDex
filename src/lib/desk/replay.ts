// Replay: 10,000 simulated sessions plus the real history of the plan's rule.
//
// A TypeScript port of trader-timemachine (timemachine.py), kept to its method:
//  1. The pool: FULL sessions (all 78 five-minute bars, 9:30 to 16:00 New York
//     time) before the plan's day. Each bar becomes four ratios to the bar
//     before it: open, high, low and close over the previous close.
//  2. One replay starts at the entry. For each bar left until the flat-by time
//     it draws a past bar from the same time of day (plus or minus 2 bars) and
//     scales it to the current price. Stop first, then target; a bar that
//     touches both counts as the stop.
//  3. The history: the plan's own rule run again on real past sessions (a longer
//     stretch than the pool). That is what really happened, not a simulation.
//     The opening-range breakout replays its range rule. Every other setup takes
//     the days the scanner's rule would have shown it on (from the daily closes
//     before each day; any day for "level"), places the entry the same distance
//     from the prior close as the plan does, and keeps the plan's stop % and R.
//  4. The verdict weighs the target's R: at 2R the target has to come first in
//     1 of 3 replays that hit a side just to break even.
// Draws come from a seeded generator (seed 19), so the same plan and data give
// the same numbers. It is a simulation, not a prediction.

import { closeMinutes, isTradingDay, zonedParts } from "../market-clock";
import { round2 } from "../r";
import { findSetups, MIN_DAILY, SETUP_TAGS } from "./setups";

export const SESSION_BARS = 78;
export const MIN_SESSIONS = 20;
export const REPLAYS = 10_000;
export const SEED = 19;
export const WINDOW = 2;
const OPEN_MIN = 9 * 60 + 30;
const COIN_FLIP = 0.05;
const STRONG = 0.15;
const MANY_NEITHER = 0.4;

export type Bar5 = { t: string; o: number; h: number; l: number; c: number };
/** A daily close, New York trading date. */
export type DailyClose = { date: string; c: number };
/** Fewer past trades than this, and the history says it is an anecdote. */
export const FEW_TRADES = 10;
type SlotBar = { o: number; h: number; l: number; c: number };
type Session = { date: string; bars: SlotBar[] };

export type ReplayPlan = {
  symbol: string;
  /** Trading day of the plan, New York. Only sessions before it are pooled. */
  date: string;
  setup: string;
  entry: number;
  stop: number;
  target: number;
  /** The entry happens at the close of this bar (0 = the 9:30 bar). */
  entryBar: number;
  /** Flat-by, "HH:MM" New York: each replay ends there. */
  until: string;
  orMinutes: number;
  /** The Planner's stop rule, replayed on each past session's own range. */
  stopRule: string;
};

export type History = {
  sessions: number;
  /** Sessions the setup appeared on (the scanner's daily rule); null when every session counts. */
  eligible: number | null;
  triggered: number;
  target: number;
  stop: number;
  close: number;
  green: number;
  avgR: number | null;
  rule: string | null;
  note: string | null;
};

export type Replay = {
  ok: true;
  symbol: string;
  replays: number;
  seed: number;
  window: number;
  from: string;
  until: string;
  barsLeft: number;
  pTarget: number;
  pStop: number;
  pNeither: number;
  pGreen: number;
  medianClose: number;
  p5Close: number;
  p95Close: number;
  avgR: number;
  rAtTarget: number;
  poolSessions: number;
  poolFrom: string;
  poolTo: string;
  history: History;
  verdict: string;
  notes: string[];
  note: string;
  demoData: boolean;
};

export type ReplayError = { ok: false; message: string };

/** mulberry32: small, fast, seeded. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Full sessions before `before`, oldest first. Bars off the 5-minute grid or outside 9:30–16:00 are dropped. */
export function fullSessions(bars: Bar5[], before: string): Session[] {
  const days = new Map<string, Map<number, SlotBar>>();
  for (const b of bars) {
    const at = new Date(b.t);
    if (at.getUTCSeconds() || at.getUTCMinutes() % 5) continue;
    const p = zonedParts(at);
    const slot = (p.minutes - OPEN_MIN) / 5;
    if (slot < 0 || slot >= SESSION_BARS || p.date >= before) continue;
    if (![b.o, b.h, b.l, b.c].every((x) => Number.isFinite(x) && x > 0)) continue;
    if (!days.has(p.date)) days.set(p.date, new Map());
    days.get(p.date)!.set(slot, { o: b.o, h: b.h, l: b.l, c: b.c });
  }
  return [...days.entries()]
    .filter(([, s]) => s.size === SESSION_BARS)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, s]) => ({ date, bars: Array.from({ length: SESSION_BARS }, (_, i) => s.get(i)!) }));
}

function buildPool(sessions: Session[]): [number, number, number, number][][] {
  const pool: [number, number, number, number][][] = Array.from({ length: SESSION_BARS }, () => []);
  for (const { bars: D } of sessions)
    for (let i = 1; i < SESSION_BARS; i++) {
      const pc = D[i - 1].c;
      pool[i].push([D[i].o / pc, D[i].h / pc, D[i].l / pc, D[i].c / pc]);
    }
  return pool;
}

const pct = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

export function simulate(pool: [number, number, number, number][][], entry: number, stop: number, target: number, k: number, last: number, replays = REPLAYS, seed = SEED, window = WINDOW) {
  const risk = entry - stop;
  const rTarget = Math.round(((target - entry) / risk) * 1e4) / 1e4;
  const rand = rng(seed);
  const slot = (i: number) => (window === 0 ? i : Math.min(SESSION_BARS - 1, Math.max(1, i + Math.floor(rand() * (2 * window + 1)) - window)));
  const counts = { target: 0, stop: 0, close: 0 };
  let green = 0;
  let sumR = 0;
  const closes = new Float64Array(replays);
  for (let n = 0; n < replays; n++) {
    let p = entry;
    let outcome: "target" | "stop" | null = null;
    for (let i = k + 1; i <= last; i++) {
      const col = pool[slot(i)];
      const [, h, l, c] = col[Math.floor(rand() * col.length)];
      if (outcome === null) {
        if (p * l <= stop) outcome = "stop";
        else if (p * h >= target) outcome = "target";
      }
      p *= c;
    }
    closes[n] = p;
    counts[outcome ?? "close"]++;
    if (outcome === "target" || (outcome === null && p > entry)) green++;
    sumR += outcome === "target" ? rTarget : outcome === "stop" ? -1 : (p - entry) / risk;
  }
  const sorted = Array.from(closes).sort((a, b) => a - b);
  const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
  return {
    pTarget: r4(counts.target / replays),
    pStop: r4(counts.stop / replays),
    pNeither: r4(counts.close / replays),
    pGreen: r4(green / replays),
    medianClose: round2(pct(sorted, 0.5)),
    p5Close: round2(pct(sorted, 0.05)),
    p95Close: round2(pct(sorted, 0.95)),
    avgR: Math.round((sumR / replays) * 1000) / 1000,
    rAtTarget: rTarget,
  };
}

/** The plan's stop rule on one past session: the Planner's own arithmetic, on that day's range. */
function ruleStop(rule: string, oh: number, ol: number, entry: number, stopPct: number): number {
  if (rule === "range-midpoint") return round2((oh + ol) / 2);
  if (rule === "range-low") return round2(ol - 0.01);
  return round2(entry * (1 - stopPct / 100));
}

/** The opening-range breakout rule on every pooled session: entry at the first close above the range, then stop first, then target. */
export function historyReplay(sessions: Session[], p: ReplayPlan, last: number, daily: DailyClose[] = []): History {
  if (p.setup !== "opening-range breakout") return setupHistory(sessions, p, last, daily);
  const n = p.orMinutes / 5;
  const targetR = (p.target - p.entry) / (p.entry - p.stop);
  const stopPct = (100 * (p.entry - p.stop)) / p.entry;
  const rule = p.stopRule === "range-midpoint" || p.stopRule === "range-low" ? p.stopRule : "percent";
  const trades: Trade[] = [];
  for (const { bars: D } of sessions) {
    const oh = Math.max(...D.slice(0, n).map((b) => b.h));
    const ol = Math.min(...D.slice(0, n).map((b) => b.l));
    let kk = -1;
    for (let i = n; i <= last; i++)
      if (D[i].c > oh) {
        kk = i;
        break;
      }
    if (kk < 0) continue;
    const e = round2(D[kk].c);
    const s = ruleStop(rule, oh, ol, e, stopPct);
    const risk = e - s;
    if (risk <= 0) continue;
    trades.push(outcome(D, kk, e, s, round2(e + targetR * risk), last));
  }
  return tally(sessions.length, null, trades,
    `${p.orMinutes}-minute range, stop ${rule === "percent" ? `${stopPct.toFixed(2)}% below entry` : rule.replace("-", " ")}, target ${targetR.toFixed(2)}R`);
}

type Trade = { outcome: "target" | "stop" | "close"; R: number };

/** From the bar after the entry to the last bar: stop first, then target (a bar touching both is the stop); else the close of the last bar. */
function outcome(D: SlotBar[], kk: number, e: number, s: number, t: number, last: number): Trade {
  const risk = e - s;
  let oc: "target" | "stop" | null = null;
  for (const b of D.slice(kk + 1, last + 1)) {
    if (b.l <= s) {
      oc = "stop";
      break;
    }
    if (b.h >= t) {
      oc = "target";
      break;
    }
  }
  const R = oc === "target" ? (t - e) / risk : oc === "stop" ? -1 : (D[last].c - e) / risk;
  return { outcome: oc ?? "close", R: Math.round(R * 100) / 100 };
}

function tally(sessions: number, eligible: number | null, trades: Trade[], rule: string, extra: string | null = null): History {
  const count = (o: string) => trades.filter((x) => x.outcome === o).length;
  const few = trades.length > 0 && trades.length < FEW_TRADES ? `Only ${trades.length} past trade${trades.length === 1 ? "" : "s"}: an anecdote, not odds.` : null;
  return {
    sessions,
    eligible,
    triggered: trades.length,
    target: count("target"),
    stop: count("stop"),
    close: count("close"),
    green: trades.filter((x) => x.R > 0).length,
    avgR: trades.length ? Math.round((trades.reduce((a, x) => a + x.R, 0) / trades.length) * 1000) / 1000 : null,
    rule,
    note: [extra, few].filter(Boolean).join(" ") || null,
  };
}

/** Every setup but the breakout: the days the scanner's rule held, the entry at the plan's distance from the prior close. */
export function setupHistory(sessions: Session[], p: ReplayPlan, last: number, daily: DailyClose[]): History {
  const closes = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  const prevIdx = (date: string) => {
    let lo = 0;
    let hi = closes.length - 1;
    let at = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (closes[mid].date < date) {
        at = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return at;
  };
  const ref = prevIdx(p.date);
  if (ref < 0) {
    return { sessions: sessions.length, eligible: null, triggered: 0, target: 0, stop: 0, close: 0, green: 0, avgR: null, rule: null,
      note: "No daily closes to place the entry from, so there is no history line." };
  }
  const tags = SETUP_TAGS[p.setup] ?? null;
  const entryPct = p.entry / closes[ref].c - 1;
  const stopPct = (p.entry - p.stop) / p.entry;
  const targetR = (p.target - p.entry) / (p.entry - p.stop);
  const trades: Trade[] = [];
  let eligible = 0;
  let gapped = 0;
  for (const { date, bars: D } of sessions) {
    const i = prevIdx(date);
    if (i < 0) continue;
    if (tags) {
      if (i + 1 < MIN_DAILY) continue;
      const found = findSetups(closes.slice(0, i + 1).map((x) => x.c));
      if (!found.some((t) => tags.includes(t))) continue;
    }
    eligible++;
    const level = round2(closes[i].c * (1 + entryPct));
    let kk = -1;
    let fill = 0;
    for (let k = 0; k <= last; k++) {
      const b = D[k];
      if (entryPct > 0 ? b.h >= level : b.l <= level) {
        // A buy stop above the prior close fills at the level, or the open if it opened a little past it;
        // more than 0.2% past is a gap over the limit: no fill. A buy below the prior close is a limit.
        if (entryPct > 0 && b.o > level * 1.002) {
          gapped++;
          break;
        }
        fill = entryPct > 0 ? Math.max(level, b.o) : Math.min(level, b.o);
        kk = k;
        break;
      }
    }
    if (kk < 0) continue;
    const e = round2(fill);
    const s = round2(e * (1 - stopPct));
    if (e - s <= 0) continue;
    trades.push(outcome(D, kk, e, s, round2(e + targetR * (e - s)), last));
  }
  const days = tags ? `days after a close the scanner showed as ${p.setup}` : "every session";
  const rule = `${days}, entry ${Math.abs(100 * entryPct).toFixed(2)}% ${entryPct > 0 ? "above" : "below"} the prior close watched from the open, stop ${(100 * stopPct).toFixed(2)}% below, target ${targetR.toFixed(2)}R`;
  const extra = gapped ? `${gapped} day${gapped === 1 ? "" : "s"} gapped past the entry and did not fill.` : null;
  return tally(sessions.length, tags ? eligible : null, trades, rule, extra);
}

type Odds = { pTarget: number; pStop: number; pNeither: number; avgR: number; rAtTarget: number };

function lean(m: Odds): { gap: number; share: number; even: number } | null {
  if (m.pTarget + m.pStop <= 0) return null;
  const share = m.pTarget / (m.pTarget + m.pStop);
  const even = 1 / (1 + (m.rAtTarget || 1));
  return { gap: share - even, share, even };
}

/** One line from the numbers, with trader-timemachine's thresholds and wording. */
export function verdict(m: Odds, until: string): string {
  const lv = lean(m);
  if (!lv) return `No replay reached the target or the stop by ${until}: the price at ${until} decides every one.`;
  const oneR = Math.abs(m.rAtTarget - 1) < 0.005;
  const head =
    Math.abs(lv.gap) < COIN_FLIP
      ? oneR
        ? "Close to a coin flip"
        : "Close to break-even"
      : Math.abs(lv.gap) < STRONG
        ? lv.gap > 0
          ? "Leans toward the target"
          : "Leans toward the stop"
        : lv.gap > 0
          ? "Strongly toward the target"
          : "Strongly toward the stop";
  const odds = `target first ${(100 * m.pTarget).toFixed(1)}% vs stop first ${(100 * m.pStop).toFixed(1)}%`;
  if (oneR) return `${head}: ${odds}.`;
  return `${head}: at ${Math.round(m.rAtTarget * 100) / 100}R the target has to come first in ${Math.round(100 * lv.even)}% of the replays that hit one side; it did in ${Math.round(100 * lv.share)}% (${odds}).`;
}

export function verdictNotes(m: Odds, until: string): string[] {
  const notes: string[] = [];
  const lv = lean(m);
  if (m.pNeither > MANY_NEITHER && lv) notes.push(`${(100 * m.pNeither).toFixed(1)}% of the replays hit neither by ${until}; the price at ${until} decides those.`);
  if (lv && Math.abs(lv.gap) >= COIN_FLIP && m.avgR !== 0 && m.avgR > 0 !== lv.gap > 0)
    notes.push(`Average R is ${m.avgR > 0 ? "+" : ""}${m.avgR.toFixed(3)} all the same: the replays that hit neither pull it the other way.`);
  return notes;
}

/** Where the entry bar is for a plan made at `now`: the first bar after the range for a breakout, else the bar in progress. */
export function entryBarFor(now: Date, setup: string, orMinutes: number): number {
  const { minutes } = zonedParts(now);
  const current = Math.floor((minutes - OPEN_MIN) / 5);
  const first = setup === "opening-range breakout" ? orMinutes / 5 : 0;
  return Math.min(SESSION_BARS - 2, Math.max(first, current));
}

/** The plan's trading day for pooling: today while today's session is still to come or running, else everything so far. */
export function poolBefore(now: Date): { date: string; before: string } {
  const { date, minutes } = zonedParts(now);
  const before = isTradingDay(date) && minutes < closeMinutes(date) ? date : "9999-12-31";
  return { date, before };
}

export type ReplayOptions = {
  /** Daily closes for the setup rules; the history for setups other than the breakout needs them. */
  daily?: DailyClose[];
  /** The simulation pools sessions from this date on; the history uses every session in `bars`. */
  poolFrom?: string;
};

export function replay(bars: Bar5[], p: ReplayPlan, before: string, demoData = false, replays = REPLAYS, opts: ReplayOptions = {}): Replay | ReplayError {
  if (!(p.stop < p.entry && p.target > p.entry)) return { ok: false, message: "The replay needs a stop below the entry and a target above it." };
  const [uh, um] = p.until.split(":").map(Number);
  const end = closeMinutes(p.date);
  let untilMin = Math.min(uh * 60 + um, end);
  untilMin -= (untilMin - OPEN_MIN) % 5;
  const last = (untilMin - OPEN_MIN) / 5 - 1;
  const k = p.entryBar;
  if (last <= k) return { ok: false, message: `Flat-by ${hhmm(untilMin)} leaves nothing to replay after the ${hhmm(OPEN_MIN + 5 * (k + 1))} entry.` };
  const all = fullSessions(bars, before);
  const sessions = opts.poolFrom ? all.filter((x) => x.date >= opts.poolFrom!) : all;
  if (sessions.length < MIN_SESSIONS)
    return { ok: false, message: `Only ${sessions.length} full session(s) of ${p.symbol} in the data; the replay needs at least ${MIN_SESSIONS}. Thin names often miss 5-minute bars on the IEX feed.` };
  const mc = simulate(buildPool(sessions), p.entry, p.stop, p.target, k, last, replays);
  const until = hhmm(untilMin);
  return {
    ok: true,
    symbol: p.symbol,
    replays,
    seed: SEED,
    window: WINDOW,
    from: hhmm(OPEN_MIN + 5 * (k + 1)),
    until,
    barsLeft: last - k,
    ...mc,
    poolSessions: sessions.length,
    poolFrom: sessions[0].date,
    poolTo: sessions[sessions.length - 1].date,
    history: historyReplay(all, p, last, opts.daily),
    verdict: verdict(mc, until),
    notes: verdictNotes(mc, until),
    note: `A simulation built from ${p.symbol}'s own last ${sessions.length} full sessions. It is not a prediction: earnings, news and halts can do things those sessions never did. Same seed, same numbers.`,
    demoData,
  };
}
