import "server-only";
import { randomUUID } from "node:crypto";
import type { EntryTicket } from "../desk/risk";
import { demoPatchTrade, demoTrades, store } from "../data/demo";
import { zonedParts } from "../market-clock";
import { resultR, resultUsd } from "../r";
import type { Broker, BrokerOrder, Position } from "./types";

// Demo-mode broker. Nothing leaves the server: a limit entry "fills" at its
// limit at once, a stop-limit entry stays working, and flatten closes the
// demo trade at its last price. Every result is labelled simulated in the app.

const orders = new Map<string, BrokerOrder>();

function openTrade(symbol: string) {
  return demoTrades(new Date()).find((t) => t.symbol === symbol && t.exitPrice === null) ?? null;
}

export class SimulatedBroker implements Broker {
  readonly kind = "simulated" as const;

  async submitEntry(t: EntryTicket, clientOrderId: string): Promise<BrokerOrder> {
    const id = `sim-${randomUUID()}`;
    const filled = t.entryType === "limit";
    const o: BrokerOrder = {
      id,
      clientOrderId,
      symbol: t.symbol,
      side: "buy",
      type: t.entryType,
      status: filled ? "filled" : "accepted",
      filledQty: filled ? t.qty : 0,
      filledAvgPrice: filled ? t.limitPrice : null,
      legs: [
        { id: `${id}-tp`, type: "target", status: filled ? "new" : "held", price: t.target },
        { id: `${id}-sl`, type: "stop", status: filled ? "new" : "held", price: t.stop },
      ],
    };
    orders.set(id, o);
    if (filled) {
      const now = new Date();
      store.extra.push({
        id: `sim-trade-${id}`,
        planId: null,
        symbol: t.symbol,
        setup: "untagged",
        date: zonedParts(now).date,
        qty: t.qty,
        plannedEntry: t.entry,
        stop: t.stop,
        target: t.target,
        flatBy: store.settings.flatBy,
        entryPrice: t.limitPrice,
        enteredAt: now.toISOString(),
        exitPrice: null,
        exitedAt: null,
        exitReason: null,
        resultUsd: null,
        resultR: null,
        rulesFollowed: null,
        ruleBreaks: [],
        lastPrice: t.limitPrice,
        lastPriceAt: now.toISOString(),
        notes: "Simulated fill in demo mode.",
        mood: null,
        screenshotUrl: null,
        reviewedAt: null,
        paper: true,
      });
    }
    return o;
  }

  async flatten(symbol: string, qty: number, clientOrderId: string): Promise<BrokerOrder> {
    const t = openTrade(symbol);
    const id = `sim-${randomUUID()}`;
    for (const o of orders.values()) if (o.symbol === symbol) o.legs.forEach((l) => (l.status = "canceled"));
    if (t) {
      const exit = t.lastPrice ?? t.entryPrice;
      const now = new Date();
      const flatBy = (t.flatBy ?? store.settings.flatBy).split(":").map(Number);
      const late = zonedParts(now).minutes >= flatBy[0] * 60 + flatBy[1];
      demoPatchTrade(t.id, {
        exitPrice: exit,
        exitedAt: now.toISOString(),
        exitReason: late ? "flat-by" : "manual",
        resultUsd: resultUsd(t.entryPrice, exit, qty),
        resultR: resultR(t.entryPrice, exit, t.stop),
        rulesFollowed: t.ruleBreaks.length === 0,
      });
    }
    const o: BrokerOrder = {
      id,
      clientOrderId,
      symbol,
      side: "sell",
      type: "market",
      status: t ? "filled" : "rejected",
      filledQty: t ? qty : 0,
      filledAvgPrice: t?.lastPrice ?? null,
      legs: [],
    };
    orders.set(id, o);
    return o;
  }

  async cancel(brokerOrderId: string): Promise<void> {
    const o = orders.get(brokerOrderId);
    if (o) {
      o.status = "canceled";
      o.legs.forEach((l) => (l.status = "canceled"));
    }
  }

  async order(brokerOrderId: string) {
    return orders.get(brokerOrderId) ?? null;
  }

  async orderByClientId(clientOrderId: string) {
    return [...orders.values()].find((o) => o.clientOrderId === clientOrderId) ?? null;
  }

  async position(symbol: string): Promise<Position | null> {
    const t = openTrade(symbol);
    return t ? { symbol, qty: t.qty, avgEntry: t.entryPrice, lastPrice: t.lastPrice } : null;
  }

  async positions(): Promise<Position[]> {
    return demoTrades(new Date())
      .filter((t) => t.exitPrice === null)
      .map((t) => ({ symbol: t.symbol, qty: t.qty, avgEntry: t.entryPrice, lastPrice: t.lastPrice }));
  }

  async buyingPower() {
    return null;
  }

  async openingRange(symbol: string) {
    // A made-up range near the last price so the Planner can be tried.
    const t = demoTrades(new Date()).find((x) => x.symbol === symbol);
    const base = t?.entryPrice ?? 100;
    return { high: +(base * 1.004).toFixed(2), low: +(base * 0.996).toFixed(2), bars: 15 };
  }

  async lastPrice(symbol: string) {
    const t = demoTrades(new Date()).find((x) => x.symbol === symbol);
    return t?.lastPrice ? { price: t.lastPrice, at: t.lastPriceAt ?? new Date().toISOString() } : null;
  }
}
