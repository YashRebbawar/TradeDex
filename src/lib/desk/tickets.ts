import "server-only";
import type { OrderStatus, OrderTicket, Trade } from "../types";
import { getDesk, isDemo } from "../data";
import {
  audit,
  auditCountSince,
  claimOrder,
  currentUserId,
  getOrder,
  insertAlerts,
  insertOrder,
  insertPlan,
  listOrders,
  setPlanStatus,
  updateOrder,
} from "../data/desk";
import { accountOf, broker, liveKeysSet } from "../broker";
import type { Broker, BrokerOrder } from "../broker/types";
import { isClosed } from "../review";
import { GATE_REVIEWED, liveGate } from "../weekly";
import { rMultiple } from "../format";
import { zonedParts } from "../market-clock";
import { fingerprint } from "./fingerprint";
import type { PlanInput } from "./plan-math";
import { buildEntry, dayState } from "./build";
import { runReplay } from "./replay-run";
import {
  checkCancel,
  checkEntry,
  checkFlatten,
  type CancelTicket,
  type FlattenTicket,
  type Verdict,
} from "./risk";

export type Outcome = { ok: boolean; message: string; reasons?: string[]; orderId?: string };

/** Orders sent from this app in the last week: enough for today's state and the desk. */
const recent = () => new Date(Date.now() - 7 * 86400_000).toISOString();

async function buyingPower(b: Broker | null): Promise<number | null> {
  try {
    return b ? await b.buyingPower() : null;
  } catch {
    return null;
  }
}

/** Whether live orders may go out now, and if not, why. Paper tickets do not need it. */
export function liveStatus(trades: Trade[], now: Date): { ready: boolean; why: string } {
  if (isDemo()) return { ready: false, why: "demo mode never trades live" };
  const g = liveGate(trades, now);
  if (!g.passed) {
    const month = g.monthOk ? "" : ", under a month of paper results";
    return { ready: false, why: `${g.reviewed} of ${GATE_REVIEWED} paper trades reviewed, average ${rMultiple(g.avgR)}${month}` };
  }
  if (!liveKeysSet()) return { ready: false, why: "no live keys on the server" };
  return { ready: true, why: "" };
}

/** The account a symbol's exit goes to: the open trade's own, else the desk's current one. */
function exitAccount(symbol: string, trades: Trade[], deskPaper: boolean): boolean {
  const open = trades.find((t) => t.symbol === symbol && !isClosed(t));
  return open ? open.paper : deskPaper;
}

/** Everything the Planner needs to preview a plan exactly as the server will check it. */
export async function plannerContext(now: Date) {
  const desk = await getDesk(now);
  const orders = await listOrders(recent());
  const b = broker(accountOf(desk.settings.paper));
  const bp = await buyingPower(b);
  const nyDate = zonedParts(now).date;
  const day = dayState(desk.trades, orders, desk.settings, nyDate, bp, undefined, liveStatus(desk.trades, now));
  return { desk, nyDate, day, brokerKind: b?.kind ?? null };
}

export async function createEntryTicket(p: PlanInput, withAlerts: boolean, now: Date): Promise<Outcome> {
  const userId = await currentUserId();
  const { desk, nyDate, day } = await plannerContext(now);
  const built = buildEntry(p, desk.settings, day, now);
  if (!built.ticket || !built.verdict) return { ok: false, message: built.problem ?? "The plan is incomplete." };
  const t = built.ticket;
  // Every plan carries its replay odds. A failed replay is saved as its reason and does not block the ticket.
  const replay = await runReplay(p, now);

  const planId = await insertPlan({
    symbol: t.symbol,
    date: nyDate,
    setup: p.setup,
    entry: t.entry,
    orHigh: p.orHigh,
    orLow: p.orLow,
    stop: t.stop,
    stopRule: p.stopRule,
    target: t.target,
    targetR: built.rr,
    flatBy: p.flatBy,
    status: "sent",
    replay,
  });
  let order: OrderTicket;
  try {
    order = await insertOrder(
      {
        planId,
        kind: "entry",
        symbol: t.symbol,
        fingerprint: fingerprint(t),
        payload: t,
        riskVerdict: built.verdict.verdict,
        riskReasons: built.verdict.reasons,
        checkedAt: now.toISOString(),
        approvedAt: null,
        brokerOrderId: null,
        brokerStatus: null,
        legs: [],
        status: "waiting",
        error: null,
        paper: t.paper,
      },
      userId,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, message: msg.includes("orders_one_working_entry") ? `There is already a working ticket for ${t.symbol}.` : msg };
  }
  if (withAlerts) {
    await insertAlerts([
      { type: "stop", symbol: t.symbol, level: t.stop, time: null, date: nyDate, planId, note: `${t.symbol} at the stop`, channel: "push" },
      { type: "target", symbol: t.symbol, level: t.target, time: null, date: nyDate, planId, note: `${t.symbol} at the target`, channel: "push" },
      { type: "flat-by", symbol: t.symbol, level: null, time: p.flatBy, date: nyDate, planId, note: `Flat-by: close ${t.symbol}`, channel: "push" },
    ]);
  }
  await audit(userId, "ticket_created", { orderId: order.id, verdict: built.verdict.verdict, ticket: t });
  return { ok: true, message: "Sent to the Order desk.", orderId: order.id };
}

async function openQty(b: Broker | null, symbol: string, trades: Trade[]): Promise<number | null> {
  if (b) {
    const p = await b.position(symbol);
    return p && p.qty > 0 ? p.qty : null;
  }
  const t = trades.find((x) => x.symbol === symbol && !isClosed(x));
  return t ? t.qty : null;
}

/** A closing sell for an open position. It still needs approval, but limits never block it. */
export async function createFlattenTicket(symbol: string, now: Date): Promise<Outcome> {
  const userId = await currentUserId();
  const orders = await listOrders(recent());
  const waiting = orders.find((o) => o.kind === "flatten" && o.symbol === symbol && o.status === "waiting");
  if (waiting) return { ok: true, message: "A Close ticket is already waiting.", orderId: waiting.id };
  const desk = await getDesk(now);
  const paper = exitAccount(symbol, desk.trades, desk.settings.paper);
  const qty = await openQty(broker(accountOf(paper)), symbol, desk.trades);
  if (qty === null) return { ok: false, message: `No open position in ${symbol}.` };
  const t: FlattenTicket = {
    kind: "flatten",
    symbol,
    side: "sell",
    qty,
    type: "market",
    timeInForce: "day",
    paper,
    date: zonedParts(now).date,
  };
  const v = checkFlatten(t, qty);
  const order = await insertOrder(
    {
      planId: null,
      kind: "flatten",
      symbol,
      fingerprint: fingerprint(t),
      payload: t,
      riskVerdict: v.verdict,
      riskReasons: v.reasons,
      checkedAt: now.toISOString(),
      approvedAt: null,
      brokerOrderId: null,
      brokerStatus: null,
      legs: [],
      status: "waiting",
      error: null,
      paper,
    },
    userId,
  );
  await audit(userId, "ticket_created", { orderId: order.id, ticket: t });
  return { ok: true, message: "Close ticket waiting for approval.", orderId: order.id };
}

/** Cancelling an unfilled entry cancels its whole bracket. Single legs are not offered: that would drop the stop. */
export async function createCancelTicket(orderId: string, now: Date): Promise<Outcome> {
  const userId = await currentUserId();
  const target = await getOrder(orderId);
  if (!target || target.kind !== "entry" || target.status !== "submitted" || !target.brokerOrderId) {
    return { ok: false, message: "Only a working, unfilled entry can be cancelled." };
  }
  const t: CancelTicket = { kind: "cancel", symbol: target.symbol, brokerOrderId: target.brokerOrderId, paper: target.paper, date: zonedParts(now).date };
  const order = await insertOrder(
    {
      planId: target.planId,
      kind: "cancel",
      symbol: target.symbol,
      fingerprint: fingerprint(t),
      payload: t,
      riskVerdict: "PASS",
      riskReasons: [],
      checkedAt: now.toISOString(),
      approvedAt: null,
      brokerOrderId: null,
      brokerStatus: null,
      legs: [],
      status: "waiting",
      error: null,
      paper: t.paper,
    },
    userId,
  );
  return { ok: true, message: "Cancel ticket waiting for approval.", orderId: order.id };
}

const MAX_SENDS_PER_MINUTE = 5;

/**
 * The only path to the broker. In order: the ticket is waiting and for today,
 * its fingerprint still matches its contents, the risk check passes now, the
 * ticket is claimed exactly once, and only then is it sent.
 */
export async function approveTicket(id: string, now: Date): Promise<Outcome> {
  const userId = await currentUserId();
  const order = await getOrder(id);
  if (!order) return { ok: false, message: "No such ticket." };
  if (order.status !== "waiting") return { ok: false, message: `This ticket is already ${order.status}.` };

  const nyDate = zonedParts(now).date;
  if (order.payload.date !== nyDate) {
    await updateOrder(id, userId, { status: "expired" });
    return { ok: false, message: "This ticket was for an earlier day and has expired." };
  }
  if (fingerprint(order.payload) !== order.fingerprint) {
    await audit(userId, "fingerprint_mismatch", { orderId: id });
    return { ok: false, message: "The ticket changed after it was made. Make a new one." };
  }
  const sent = await auditCountSince(userId, "order_send", new Date(now.getTime() - 60_000).toISOString());
  if (sent >= MAX_SENDS_PER_MINUTE) return { ok: false, message: "Too many orders in the last minute. Wait a moment." };

  // Each ticket goes to its own account's broker; an exit is never sent to the other account.
  const b = broker(accountOf(order.payload.paper));
  const desk = await getDesk(now);
  let v: Verdict;
  if (order.payload.kind === "entry") {
    const orders = await listOrders(recent());
    const day = dayState(desk.trades, orders, desk.settings, nyDate, await buyingPower(b), id, liveStatus(desk.trades, now));
    v = checkEntry(order.payload, desk.settings, day, now);
  } else if (order.payload.kind === "flatten") {
    v = checkFlatten(order.payload, await openQty(b, order.symbol, desk.trades));
  } else {
    const working = b ? await b.order(order.payload.brokerOrderId) : null;
    v = checkCancel(order.payload, !!working && ["new", "accepted", "held", "pending_new", "partially_filled"].includes(working.status));
  }
  await updateOrder(id, userId, { riskVerdict: v.verdict, riskReasons: v.reasons, checkedAt: now.toISOString() });
  if (v.verdict === "BLOCK") return { ok: false, message: "Blocked by the risk check.", reasons: v.reasons };

  if (!(await claimOrder(id, userId, order.fingerprint))) return { ok: false, message: "This ticket was already handled." };
  await audit(userId, "order_send", { orderId: id, fingerprint: order.fingerprint, kind: order.kind });

  if (!b) {
    const which = order.payload.paper ? "paper" : "live";
    await updateOrder(id, userId, { status: "failed", error: `No ${which} broker keys on the server.` });
    return { ok: false, message: `No ${which} broker keys on the server, so nothing was sent.` };
  }
  try {
    let result: BrokerOrder | null = null;
    if (order.payload.kind === "entry") result = await b.submitEntry(order.payload, id);
    else if (order.payload.kind === "flatten") result = await b.flatten(order.symbol, order.payload.qty, id);
    else await b.cancel(order.payload.brokerOrderId);
    await recordResult(id, userId, order, result);
    return { ok: true, message: order.kind === "cancel" ? "Cancel sent." : "Sent to the broker." };
  } catch (e) {
    // The broker may have taken it even though the reply failed: look it up by our id.
    const found = order.kind !== "cancel" ? await b.orderByClientId(id).catch(() => null) : null;
    if (found) {
      await recordResult(id, userId, order, found);
      return { ok: true, message: "Sent to the broker." };
    }
    const msg = e instanceof Error ? e.message : String(e);
    await updateOrder(id, userId, { status: "failed", error: msg });
    return { ok: false, message: `The broker refused it: ${msg}` };
  }
}

async function recordResult(id: string, userId: string, order: OrderTicket, r: BrokerOrder | null) {
  if (order.payload.kind === "cancel") {
    await updateOrder(id, userId, { status: "filled", brokerStatus: "canceled" });
    const all = await listOrders(recent());
    const entry = all.find((o) => o.brokerOrderId === (order.payload as CancelTicket).brokerOrderId);
    if (entry) {
      await updateOrder(entry.id, userId, { status: "canceled", brokerStatus: "canceled" });
      if (entry.planId) await setPlanStatus(entry.planId, "expired");
    }
    return;
  }
  if (!r) return;
  await updateOrder(id, userId, {
    status: statusFrom(r.status),
    brokerOrderId: r.id,
    brokerStatus: r.status,
    legs: r.legs,
  });
}

function statusFrom(broker: string): OrderStatus {
  if (broker === "filled") return "filled";
  if (["canceled", "expired", "done_for_day", "replaced"].includes(broker)) return "canceled";
  if (["rejected", "suspended"].includes(broker)) return "failed";
  return "submitted";
}

export async function rejectTicket(id: string): Promise<Outcome> {
  const userId = await currentUserId();
  const order = await getOrder(id);
  if (!order || order.status !== "waiting") return { ok: false, message: "Only a waiting ticket can be rejected." };
  await updateOrder(id, userId, { status: "rejected" });
  if (order.planId && order.kind === "entry") await setPlanStatus(order.planId, "expired");
  await audit(userId, "ticket_rejected", { orderId: id });
  return { ok: true, message: "Rejected." };
}

/** Brings sent orders up to date from the broker, and expires tickets left from earlier days. */
export async function refreshOrders(now: Date): Promise<OrderTicket[]> {
  const userId = await currentUserId();
  const orders = await listOrders(recent());
  const brokers = { paper: broker("paper"), live: broker("live") };
  const nyDate = zonedParts(now).date;
  for (const o of orders) {
    const b = brokers[accountOf(o.paper)];
    if (o.status === "waiting" && o.payload.date !== nyDate) {
      await updateOrder(o.id, userId, { status: "expired" });
      o.status = "expired";
    } else if (b && o.status === "submitted" && o.brokerOrderId) {
      const r = await b.order(o.brokerOrderId).catch(() => null);
      if (r) {
        const status = statusFrom(r.status);
        if (status !== o.status || r.status !== o.brokerStatus || JSON.stringify(r.legs) !== JSON.stringify(o.legs)) {
          await updateOrder(o.id, userId, { status, brokerStatus: r.status, legs: r.legs });
          Object.assign(o, { status, brokerStatus: r.status, legs: r.legs });
        }
      }
    }
  }
  return orders;
}
