import "server-only";
import { marketData } from "../market";
import { entryLimit, stopFrom, targetFrom, type PlanInput } from "./plan-math";
import { entryBarFor, poolBefore, replay, type Replay, type ReplayError } from "./replay";

const DAYS_OF_BARS = 95; // about 60 sessions of 5-minute bars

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
    const bars = await md.bars5m(p.symbol, new Date(now.getTime() - DAYS_OF_BARS * 86400_000), now);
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
    );
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not load the bars." };
  }
}
