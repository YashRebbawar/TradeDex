import "server-only";
import { isDemo } from "../data";
import { AlpacaPaper } from "./alpaca";
import { SimulatedBroker } from "./sim";
import type { Broker } from "./types";

let sim: SimulatedBroker | null = null;

/** The broker this server talks to: Alpaca paper with keys set, simulated in demo mode, else none. */
export function broker(): Broker | null {
  if (isDemo()) return (sim ??= new SimulatedBroker());
  const id = process.env.ALPACA_PAPER_KEY_ID;
  const secret = process.env.ALPACA_PAPER_SECRET_KEY;
  if (!id || !secret) return null;
  return new AlpacaPaper(id, secret, process.env.ALPACA_FEED || "iex");
}
