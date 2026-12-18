import type { EntryTicket } from "../desk/risk";

export type BrokerOrder = {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: string;
  type: string;
  status: string;
  filledQty: number;
  filledAvgPrice: number | null;
  legs: { id: string; type: string; status: string; price: number | null }[];
};

export type Position = { symbol: string; qty: number; avgEntry: number; lastPrice: number | null };

export interface Broker {
  readonly kind: "alpaca-paper" | "alpaca-live" | "simulated";
  /** Sends a bracket order: entry, then a stop and a target once filled. */
  submitEntry(t: EntryTicket, clientOrderId: string): Promise<BrokerOrder>;
  /** Cancels every open order in the symbol (the bracket legs), then sells `qty` at market. */
  flatten(symbol: string, qty: number, clientOrderId: string): Promise<BrokerOrder>;
  cancel(brokerOrderId: string): Promise<void>;
  order(brokerOrderId: string): Promise<BrokerOrder | null>;
  /** Finds an order by the id we sent, to learn whether a send that errored reached the broker. */
  orderByClientId(clientOrderId: string): Promise<BrokerOrder | null>;
  position(symbol: string): Promise<Position | null>;
  positions(): Promise<Position[]>;
  buyingPower(): Promise<number | null>;
  /** High and low of the first `minutes` after the open, from 1-minute bars. */
  openingRange(symbol: string, date: string, minutes: number): Promise<{ high: number; low: number; bars: number } | null>;
  lastPrice(symbol: string): Promise<{ price: number; at: string } | null>;
}

export class BrokerError extends Error {}
