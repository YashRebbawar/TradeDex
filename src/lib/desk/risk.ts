// The risk check: PASS or BLOCK, with a reason for every rule.
// Entries must pass every rule. Exits (flatten) are never blocked by limits.

import type { Settings } from "../types";
import { closeMinutes, isTradingDay, zonedParts } from "../market-clock";
import { round2 } from "../r";
import { rewardRisk } from "./plan-math";

export type EntryTicket = {
  kind: "entry";
  symbol: string;
  side: "buy";
  qty: number;
  entryType: "stop_limit" | "limit";
  /** Trigger price for stop-limit; the limit for a limit order. */
  entry: number;
  /** Worst-case fill: the limit price sent to the broker. */
  limitPrice: number;
  stop: number;
  target: number;
  timeInForce: "day";
  paper: boolean;
  /** New York trading day the ticket is for. */
  date: string;
};

export type FlattenTicket = {
  kind: "flatten";
  symbol: string;
  side: "sell";
  qty: number;
  type: "market";
  timeInForce: "day";
  paper: boolean;
  date: string;
};

export type CancelTicket = {
  kind: "cancel";
  symbol: string;
  brokerOrderId: string;
  paper: boolean;
  date: string;
};

export type Ticket = EntryTicket | FlattenTicket | CancelTicket;

export type Check = { rule: string; ok: boolean; detail: string };
export type Verdict = { verdict: "PASS" | "BLOCK"; checks: Check[]; reasons: string[] };

export type DayState = {
  tradesToday: number;
  riskUsed: number;
  /** Symbols with an open position or a working entry ticket. */
  busySymbols: string[];
  buyingPower: number | null;
  /** Whether live orders may go out: the live gate passed and live keys are on the server. Paper ignores it. */
  live?: { ready: boolean; why: string };
};

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

const fmt = (n: number) => `$${n.toFixed(2)}`;

function verdict(checks: Check[]): Verdict {
  const reasons = checks.filter((c) => !c.ok).map((c) => c.detail);
  return { verdict: reasons.length ? "BLOCK" : "PASS", checks, reasons };
}

/** The ticket's account must be the desk's current one, and live needs the gate and live keys. */
function accountCheck(t: EntryTicket, s: Settings, day: DayState): Check {
  const name = (paper: boolean) => (paper ? "paper" : "live");
  if (t.paper !== s.paper) {
    return { rule: "Account", ok: false, detail: `Ticket is for the ${name(t.paper)} account; the desk is now ${name(s.paper)}. Make a new one.` };
  }
  if (t.paper) return { rule: "Account", ok: true, detail: "Paper account" };
  const live = day.live ?? { ready: false, why: "the live gate has not passed" };
  return live.ready
    ? { rule: "Account", ok: true, detail: "LIVE account: real money" }
    : { rule: "Account", ok: false, detail: `Live trading is locked: ${live.why}` };
}

export function checkEntry(t: EntryTicket, s: Settings, day: DayState, now: Date): Verdict {
  const ny = zonedParts(now);
  const rps = t.limitPrice - t.stop;
  const maxLoss = round2(rps * t.qty);
  const rr = rewardRisk(t.limitPrice, t.stop, t.target);
  const cost = round2(t.limitPrice * t.qty);
  const cash = round2(s.budget * (1 - s.cashBufferPct / 100));
  const close = isTradingDay(ny.date) ? closeMinutes(ny.date) : 0;
  const flatBy = Math.min(toMin(s.flatBy), close);

  return verdict([
    accountCheck(t, s, day),
    {
      rule: "Ticket is for today",
      ok: t.date === ny.date,
      detail: t.date === ny.date ? `For ${t.date}` : `Ticket is for ${t.date}, today is ${ny.date} in New York`,
    },
    {
      rule: "Not blocked",
      ok: !s.blocked.includes(t.symbol),
      detail: s.blocked.includes(t.symbol) ? `${t.symbol} is on the blocked list` : `${t.symbol} is not blocked`,
    },
    {
      rule: "Whole shares",
      ok: Number.isInteger(t.qty) && t.qty >= 1,
      detail: t.qty >= 1 ? `${t.qty} shares` : "Size is 0 shares: the limits leave no room",
    },
    {
      rule: "Stop below entry, target above",
      ok: t.stop < t.limitPrice && t.target > t.limitPrice,
      detail: `Stop ${t.stop.toFixed(2)} < fill ${t.limitPrice.toFixed(2)} < target ${t.target.toFixed(2)}`,
    },
    {
      rule: "Reward:risk",
      ok: rr !== null && rr >= s.minRewardRisk,
      detail: `${rr === null ? "—" : rr.toFixed(2)} vs. minimum ${s.minRewardRisk.toFixed(2)}`,
    },
    {
      rule: "Max loss per trade",
      ok: maxLoss <= s.maxLossPerTrade,
      detail: `${fmt(maxLoss)} at the stop vs. ${fmt(s.maxLossPerTrade)}`,
    },
    {
      rule: "Max daily loss",
      ok: day.riskUsed + maxLoss <= s.maxDailyLoss,
      detail: `${fmt(day.riskUsed)} used + ${fmt(maxLoss)} vs. ${fmt(s.maxDailyLoss)}`,
    },
    {
      rule: "Trades per day",
      ok: day.tradesToday < s.maxTradesPerDay,
      detail: `${day.tradesToday} of ${s.maxTradesPerDay} used`,
    },
    {
      rule: "Budget",
      ok: cost <= cash && (day.buyingPower === null || cost <= day.buyingPower),
      detail: `Cost ${fmt(cost)} vs. ${fmt(cash)} after the cash buffer${day.buyingPower === null ? "" : `, buying power ${fmt(day.buyingPower)}`}`,
    },
    {
      rule: "One trade per symbol",
      ok: !day.busySymbols.includes(t.symbol),
      detail: day.busySymbols.includes(t.symbol) ? `Already a position or working ticket in ${t.symbol}` : "No other position in this symbol",
    },
    {
      rule: "Market day",
      ok: isTradingDay(ny.date),
      detail: isTradingDay(ny.date) ? "NYSE trading day" : "The market is closed today",
    },
    {
      rule: "Entry window",
      ok: ny.minutes >= toMin(s.entryWindowStart) && ny.minutes <= toMin(s.entryWindowEnd),
      detail: `Now ${String(Math.floor(ny.minutes / 60)).padStart(2, "0")}:${String(ny.minutes % 60).padStart(2, "0")} ET, window ${s.entryWindowStart}–${s.entryWindowEnd}`,
    },
    {
      rule: "Before flat-by",
      ok: ny.minutes < flatBy,
      detail: `Flat-by ${s.flatBy} ET`,
    },
  ]);
}

/** Exits are never blocked by limits; they only need a position to close. */
export function checkFlatten(t: FlattenTicket, positionQty: number | null): Verdict {
  const ok = positionQty !== null && t.qty >= 1 && t.qty <= positionQty;
  return verdict([
    {
      rule: "Open position",
      ok,
      detail: positionQty === null ? `No open position in ${t.symbol}` : `Selling ${t.qty} of ${positionQty} shares held`,
    },
  ]);
}

export function checkCancel(t: CancelTicket, orderOpen: boolean): Verdict {
  return verdict([
    { rule: "Order still working", ok: orderOpen, detail: orderOpen ? "Entry not filled yet" : "The order is no longer open" },
  ]);
}

/** One line in plain words, as the Order desk shows it. */
export function describe(t: Ticket): string {
  const mode = t.paper ? "paper" : "LIVE";
  if (t.kind === "entry") {
    const how = t.entryType === "stop_limit" ? `when it trades at ${t.entry.toFixed(2)} (limit ${t.limitPrice.toFixed(2)})` : `limit ${t.limitPrice.toFixed(2)}`;
    const maxLoss = (t.limitPrice - t.stop) * t.qty;
    return `Buy ${t.qty} ${t.symbol} ${how}, stop ${t.stop.toFixed(2)}, target ${t.target.toFixed(2)}, max loss ${fmt(round2(maxLoss))}, ${mode}`;
  }
  if (t.kind === "flatten") return `Sell ${t.qty} ${t.symbol} at market and cancel its stop and target, ${mode}`;
  return `Cancel the unfilled ${t.symbol} entry and its stop and target, ${mode}`;
}
