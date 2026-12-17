import "server-only";
import { isDemo } from "../data";
import { AlpacaData } from "./alpaca";
import { DemoData } from "./demo";
import type { MarketData } from "./types";

let demo: DemoData | null = null;

/** Market data for the web app: Alpaca with keys set, made-up bars in demo mode, else none. */
export function marketData(): MarketData | null {
  if (isDemo()) return (demo ??= new DemoData());
  const id = process.env.ALPACA_PAPER_KEY_ID;
  const secret = process.env.ALPACA_PAPER_SECRET_KEY;
  if (!id || !secret) return null;
  return new AlpacaData(id, secret, process.env.ALPACA_FEED || "iex");
}
