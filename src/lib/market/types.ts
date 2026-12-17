import type { Bar5 } from "../desk/replay";

export type Quote = { price: number; prevClose: number | null; at: string };

export interface MarketData {
  readonly kind: "alpaca" | "demo";
  /** 5-minute bars, oldest first. */
  bars5m(symbol: string, start: Date, end: Date): Promise<Bar5[]>;
  /** Last trade and yesterday's close per symbol; symbols with no data are left out. */
  quotes(symbols: string[]): Promise<Record<string, Quote>>;
}
