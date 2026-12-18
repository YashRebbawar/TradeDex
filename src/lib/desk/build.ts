// Pure ticket building, shared by the Planner's live preview and the server.

import type { OrderStatus, OrderTicket, Settings, Trade } from "../types";
import { limitsUsed, isClosed } from "../review";
import { zonedParts } from "../market-clock";
import { round2 } from "../r";
import { entryLimit, rewardRisk, stopFrom, targetFrom, type PlanInput } from "./plan-math";
import { size } from "./sizing";
import { checkEntry, type DayState, type EntryTicket, type Verdict } from "./risk";

const WORKING: OrderStatus[] = ["waiting", "submitting", "submitted"];

/**
 * Today's state for the risk check: trades and risk so far, including entries
 * sent but not yet showing as trades, and symbols already in play.
 */
export function dayState(trades: Trade[], orders: OrderTicket[], s: Settings, nyDate: string, buyingPower: number | null, exceptOrderId?: string, live?: DayState["live"]): DayState {
  const limits = limitsUsed(trades, s, nyDate);
  const tradedToday = new Set(trades.filter((t) => t.date === nyDate).map((t) => t.symbol));
  const pendingEntries = orders.filter(
    (o) =>
      o.id !== exceptOrderId &&
      o.kind === "entry" &&
      (o.status === "submitting" || o.status === "submitted") &&
      o.payload.date === nyDate &&
      !tradedToday.has(o.symbol),
  );
  const pendingRisk = pendingEntries.reduce((a, o) => {
    const t = o.payload as EntryTicket;
    return a + (t.limitPrice - t.stop) * t.qty;
  }, 0);
  const busy = new Set([
    ...trades.filter((t) => !isClosed(t)).map((t) => t.symbol),
    ...orders.filter((o) => o.id !== exceptOrderId && o.kind === "entry" && WORKING.includes(o.status)).map((o) => o.symbol),
  ]);
  return {
    tradesToday: limits.tradesUsed + pendingEntries.length,
    riskUsed: round2(limits.riskUsed + pendingRisk),
    busySymbols: [...busy],
    buyingPower,
    live,
  };
}

export type BuiltEntry = {
  ticket: EntryTicket | null;
  stop: number | null;
  target: number | null;
  fill: number;
  rr: number | null;
  sized: ReturnType<typeof size>;
  verdict: Verdict | null;
  problem: string | null;
};

/** Plan input to a ticket, sized and checked. Shared by the preview and by the server. */
export function buildEntry(p: PlanInput, s: Settings, day: DayState, now: Date): BuiltEntry {
  const stop = stopFrom(p);
  const target = targetFrom(p, stop);
  const fill = entryLimit(p.entry, p.entryType);
  const sized = size(fill, stop, s, day.riskUsed, day.buyingPower);
  const base = { stop, target, fill, sized, rr: null, ticket: null, verdict: null };
  if (!(p.entry > 0)) return { ...base, problem: "Enter an entry price." };
  if (stop === null) return { ...base, problem: "The stop rule needs its inputs (range, price, % or ATR)." };
  if (stop >= fill) return { ...base, problem: "The stop must be below the entry." };
  if (target === null || target <= fill) return { ...base, problem: "The target must be above the entry." };
  const ticket: EntryTicket = {
    kind: "entry",
    symbol: p.symbol,
    side: "buy",
    qty: sized.shares,
    entryType: p.entryType,
    entry: round2(p.entry),
    limitPrice: fill,
    stop,
    target,
    timeInForce: "day",
    paper: s.paper,
    date: zonedParts(now).date,
  };
  return { ...base, rr: rewardRisk(fill, stop, target), ticket, verdict: checkEntry(ticket, s, day, now), problem: null };
}

