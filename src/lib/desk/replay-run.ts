import "server-only";
import { marketData } from "../market";
import { entryLimit, stopFrom, targetFrom, type PlanInput } from "./plan-math";
import { zonedParts } from "../market-clock";
import { entryBarFor, poolBefore, replay, type Replay, type ReplayError } from "./replay";

const DAY = 86400_000;
const POOL_DAYS = 95; // the simulation pool: about 60 sessions of 5-minute bars
const HISTORY_DAYS = 365; // the history line: about 250 real sessions
const DAILY_DAYS = HISTORY_DAYS + 60; // daily closes reach back far enough for the 20-day rules on the first session

/** Runs the replay for a plan as the Planner shows it: from the worst-case fill, to the flat-by time. */
export async function runReplay(p: PlanInput, now: Date): Promise<Replay | ReplayError> {
  const md = marketData();
  if (!md) return { ok: false, message: "No Alpaca keys on the server for market data." };
  const stop = stopFrom(p);
  const target = targetFrom(p, stop);
  if (stop === null || target === null || !(p.entry > 0)) return { ok: false, message: "Set the entry, stop and target first." };
  const fill = entryLimit(p.entry, p.entryType);
  const orMinutes = p.orMinutes ?? 15;
  const { date, before } = poolBefore(now);
  try {
    const [bars, daily] = await Promise.all([
      md.bars5m(p.symbol, new Date(now.getTime() - HISTORY_DAYS * DAY), now),
      md.dailyCloses(p.symbol, new Date(now.getTime() - DAILY_DAYS * DAY), now),
    ]);
    return replay(
      bars,
      {
        symbol: p.symbol,
        date,
        setup: p.setup,
        entry: fill,
        stop,
        target,
        entryBar: entryBarFor(now, p.setup, orMinutes),
        until: p.flatBy,
        orMinutes,
        stopRule: p.stopRule,
      },
      before,
      md.kind === "demo",
      undefined,
      { daily, poolFrom: zonedParts(new Date(now.getTime() - POOL_DAYS * DAY)).date },
    );
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not load the bars." };
  }
}
