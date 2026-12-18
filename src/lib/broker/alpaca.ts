import "server-only";
import type { EntryTicket } from "../desk/risk";
import { nyTimeToDate } from "../market-clock";
import { BrokerError, type Broker, type BrokerOrder, type Position } from "./types";

// One client per account. The live endpoint is used only with the live keys, which
// the app asks for only after the live gate (see lib/weekly.ts liveGate and the
// enforce_live_gate trigger); every live order still needs its own Approve.
const TRADING = { paper: "https://paper-api.alpaca.markets", live: "https://api.alpaca.markets" } as const;
const DATA = "https://data.alpaca.markets";

type Raw = Record<string, unknown>;

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

function toOrder(o: Raw): BrokerOrder {
  const legs = ((o.legs as Raw[] | null) ?? []).map((l) => ({
    id: String(l.id),
    type: l.stop_price ? "stop" : "target",
    status: String(l.status),
    price: num(l.stop_price ?? l.limit_price),
  }));
  return {
    id: String(o.id),
    clientOrderId: String(o.client_order_id),
    symbol: String(o.symbol),
    side: String(o.side),
    type: String(o.type),
    status: String(o.status),
    filledQty: Number(o.filled_qty ?? 0),
    filledAvgPrice: num(o.filled_avg_price),
    legs,
  };
}

export class AlpacaBroker implements Broker {
  readonly kind: "alpaca-paper" | "alpaca-live";
  private trading: string;
  constructor(
    private keyId: string,
    private secret: string,
    account: "paper" | "live",
    private feed: string = "iex",
  ) {
    this.kind = account === "paper" ? "alpaca-paper" : "alpaca-live";
    this.trading = TRADING[account];
  }

  private async call(method: "GET" | "POST" | "DELETE", url: string, body?: unknown): Promise<unknown> {
    const res = await fetch(url, {
      method,
      headers: {
        "APCA-API-KEY-ID": this.keyId,
        "APCA-API-SECRET-KEY": this.secret,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return null;
    if (res.status === 204) return {};
    const text = await res.text();
    if (!res.ok) {
      let message = text;
      try {
        message = (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {}
      throw new BrokerError(`Alpaca ${res.status}: ${message}`.slice(0, 300));
    }
    return text ? JSON.parse(text) : {};
  }

  async submitEntry(t: EntryTicket, clientOrderId: string): Promise<BrokerOrder> {
    const body: Raw = {
      symbol: t.symbol,
      qty: String(t.qty),
      side: "buy",
      type: t.entryType,
      time_in_force: t.timeInForce,
      limit_price: t.limitPrice.toFixed(2),
      order_class: "bracket",
      take_profit: { limit_price: t.target.toFixed(2) },
      stop_loss: { stop_price: t.stop.toFixed(2) },
      client_order_id: clientOrderId,
    };
    if (t.entryType === "stop_limit") body.stop_price = t.entry.toFixed(2);
    return toOrder((await this.call("POST", `${this.trading}/v2/orders`, body)) as Raw);
  }

  async flatten(symbol: string, qty: number, clientOrderId: string): Promise<BrokerOrder> {
    const open = ((await this.call("GET", `${this.trading}/v2/orders?status=open&symbols=${encodeURIComponent(symbol)}&nested=true`)) ??
      []) as Raw[];
    for (const o of open) await this.call("DELETE", `${this.trading}/v2/orders/${o.id}`);
    // Shares stay held by the bracket legs until their cancels land.
    for (let i = 0; i < 20; i++) {
      const still = ((await this.call("GET", `${this.trading}/v2/orders?status=open&symbols=${encodeURIComponent(symbol)}`)) ?? []) as Raw[];
      if (still.length === 0) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const body = { symbol, qty: String(qty), side: "sell", type: "market", time_in_force: "day", client_order_id: clientOrderId };
    return toOrder((await this.call("POST", `${this.trading}/v2/orders`, body)) as Raw);
  }

  async cancel(brokerOrderId: string): Promise<void> {
    await this.call("DELETE", `${this.trading}/v2/orders/${encodeURIComponent(brokerOrderId)}`);
  }

  async order(brokerOrderId: string): Promise<BrokerOrder | null> {
    const o = await this.call("GET", `${this.trading}/v2/orders/${encodeURIComponent(brokerOrderId)}?nested=true`);
    return o ? toOrder(o as Raw) : null;
  }

  async orderByClientId(clientOrderId: string): Promise<BrokerOrder | null> {
    const o = await this.call("GET", `${this.trading}/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`);
    return o ? toOrder(o as Raw) : null;
  }

  async position(symbol: string): Promise<Position | null> {
    const p = (await this.call("GET", `${this.trading}/v2/positions/${encodeURIComponent(symbol)}`)) as Raw | null;
    return p ? toPosition(p) : null;
  }

  async positions(): Promise<Position[]> {
    return (((await this.call("GET", `${this.trading}/v2/positions`)) ?? []) as Raw[]).map(toPosition);
  }

  async buyingPower(): Promise<number | null> {
    const a = (await this.call("GET", `${this.trading}/v2/account`)) as Raw | null;
    return a ? num(a.buying_power) : null;
  }

  async openingRange(symbol: string, date: string, minutes: number) {
    const start = nyTimeToDate(date, 9 * 60 + 30).toISOString();
    const end = nyTimeToDate(date, 9 * 60 + 30 + minutes).toISOString();
    const url = `${DATA}/v2/stocks/${encodeURIComponent(symbol)}/bars?timeframe=1Min&start=${start}&end=${end}&feed=${this.feed}&limit=1000`;
    const res = (await this.call("GET", url)) as { bars?: { h: number; l: number; t: string }[] } | null;
    const bars = (res?.bars ?? []).filter((b) => b.t < end);
    if (!bars.length) return null;
    return { high: Math.max(...bars.map((b) => b.h)), low: Math.min(...bars.map((b) => b.l)), bars: bars.length };
  }

  async lastPrice(symbol: string) {
    const res = (await this.call("GET", `${DATA}/v2/stocks/${encodeURIComponent(symbol)}/trades/latest?feed=${this.feed}`)) as {
      trade?: { p: number; t: string };
    } | null;
    return res?.trade ? { price: res.trade.p, at: res.trade.t } : null;
  }
}

function toPosition(p: Raw): Position {
  return { symbol: String(p.symbol), qty: Number(p.qty), avgEntry: Number(p.avg_entry_price), lastPrice: num(p.current_price) };
}
