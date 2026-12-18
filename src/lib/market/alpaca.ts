import "server-only";
import type { Bar5, DailyClose } from "../desk/replay";
import { zonedParts } from "../market-clock";
import type { MarketData, Quote } from "./types";

const DATA = "https://data.alpaca.markets";

/** Alpaca market data: reads only. */
export class AlpacaData implements MarketData {
  readonly kind = "alpaca" as const;
  constructor(
    private keyId: string,
    private secret: string,
    private feed: string = "iex",
  ) {}

  private async get(url: string): Promise<Record<string, unknown>> {
    const res = await fetch(url, {
      headers: { "APCA-API-KEY-ID": this.keyId, "APCA-API-SECRET-KEY": this.secret },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Alpaca data ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as Record<string, unknown>;
  }

  async bars5m(symbol: string, start: Date, end: Date): Promise<Bar5[]> {
    const out: Bar5[] = [];
    let token: string | null = null;
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({
        timeframe: "5Min",
        start: start.toISOString(),
        end: end.toISOString(),
        limit: "10000",
        adjustment: "split",
        feed: this.feed,
        sort: "asc",
      });
      if (token) q.set("page_token", token);
      const res = await this.get(`${DATA}/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`);
      for (const b of (res.bars as { t: string; o: number; h: number; l: number; c: number }[] | null) ?? []) out.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c });
      token = (res.next_page_token as string | null) ?? null;
      if (!token) break;
    }
    return out;
  }

  async dailyCloses(symbol: string, start: Date, end: Date): Promise<DailyClose[]> {
    const q = new URLSearchParams({
      timeframe: "1Day",
      start: start.toISOString(),
      end: end.toISOString(),
      limit: "1000",
      adjustment: "split",
      feed: this.feed,
      sort: "asc",
    });
    const res = await this.get(`${DATA}/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`);
    // A daily bar is stamped at midnight New York time of its trading day.
    return ((res.bars as { t: string; c: number }[] | null) ?? []).map((b) => ({ date: zonedParts(new Date(b.t)).date, c: b.c }));
  }

  async quotes(symbols: string[]): Promise<Record<string, Quote>> {
    const out: Record<string, Quote> = {};
    const list = [...new Set(symbols)].sort();
    for (let i = 0; i < list.length; i += 100) {
      const q = new URLSearchParams({ symbols: list.slice(i, i + 100).join(","), feed: this.feed });
      const res = (await this.get(`${DATA}/v2/stocks/snapshots?${q}`)) as Record<
        string,
        { latestTrade?: { p: number; t: string }; prevDailyBar?: { c: number } | null } | null
      >;
      for (const [s, snap] of Object.entries(res)) {
        if (!snap?.latestTrade) continue;
        out[s] = { price: snap.latestTrade.p, prevClose: snap.prevDailyBar?.c ?? null, at: snap.latestTrade.t };
      }
    }
    return out;
  }
}
