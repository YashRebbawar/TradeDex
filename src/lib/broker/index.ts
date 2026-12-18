import "server-only";
import { isDemo } from "../data";
import { AlpacaBroker } from "./alpaca";
import { SimulatedBroker } from "./sim";
import type { Broker } from "./types";

let sim: SimulatedBroker | null = null;

export type Account = "paper" | "live";

/**
 * The broker for one account. Paper and live keys are separate server variables and are
 * never mixed: ALPACA_PAPER_KEY_ID / _SECRET_KEY and ALPACA_LIVE_KEY_ID / _SECRET_KEY.
 * Demo mode has a simulated paper broker and no live one.
 */
export function broker(account: Account = "paper"): Broker | null {
  if (isDemo()) return account === "paper" ? (sim ??= new SimulatedBroker()) : null;
  const prefix = account === "paper" ? "ALPACA_PAPER" : "ALPACA_LIVE";
  const id = process.env[`${prefix}_KEY_ID`];
  const secret = process.env[`${prefix}_SECRET_KEY`];
  if (!id || !secret) return null;
  return new AlpacaBroker(id, secret, account, process.env.ALPACA_FEED || "iex");
}

export const accountOf = (paper: boolean): Account => (paper ? "paper" : "live");

/** Whether live keys are set on the server. Says nothing about the gate. */
export const liveKeysSet = () => broker("live") !== null;
