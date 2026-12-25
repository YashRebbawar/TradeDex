import type { GoldSignal, Mt5Trade } from "@/lib/data/gold";

export type Mt5Result = { traded: boolean; text: string };

const FIVE_MIN = 5 * 60_000;
const FRAME_MS = { "5min": FIVE_MIN, "15min": 3 * FIVE_MIN, "1h": 12 * FIVE_MIN, "4h": 48 * FIVE_MIN } as const;

/** What the MT5 demo account did with a signal, or why it did nothing. Null when MT5 was not set up yet. */
export function mt5Result(s: { id: string; candleAt: string; timeframe: GoldSignal["timeframe"] | "4h" }, trades: Mt5Trade[], now: Date): Mt5Result | null {
  const t = trades.find((x) => x.signalId === s.id);
  if (t) {
    if (t.status === "skipped") return { traded: false, text: t.note || "No reason was recorded." };
    if (t.status === "failed") return { traded: false, text: t.note || "MT5 refused the order." };
    if (t.status === "open") return { traded: true, text: `Open, entered at ${t.entry?.toFixed(2) ?? "–"}` };
    const p = t.profit;
    return { traded: true, text: p === null ? "Closed" : `${p < 0 ? "Lost" : "Made"} $${Math.abs(p).toFixed(2)}` };
  }
  // No record: the worker enters a signal within 5 minutes or not at all, and writes nothing while it is off or disconnected.
  const closed = new Date(s.candleAt).getTime() + FRAME_MS[s.timeframe];
  const first = trades.length ? Math.min(...trades.map((x) => new Date(x.createdAt).getTime())) : Infinity;
  if (closed < first - FIVE_MIN) return null;
  if (now.getTime() - closed < 2 * FIVE_MIN) return { traded: false, text: "Not sent to MT5 yet." };
  return { traded: false, text: "Automatic trading was off, or MT5 was not connected." };
}

/** Signals split by where they stand: in a trade on MT5 now, new or not traded, and traded but already closed there.
 *  A trade can outlive its signal's paper result, so an open trade always counts as ongoing. */
export function splitSignals<S extends { id: string; outcome: string }>(signals: S[], trades: Mt5Trade[]) {
  const byStatus = (status: Mt5Trade["status"]) => new Map(trades.filter((t) => t.status === status && t.signalId).map((t) => [t.signalId!, t]));
  const [open, closed] = [byStatus("open"), byStatus("closed")];
  const rest = signals.filter((s) => s.outcome === "open" && !open.has(s.id));
  return {
    ongoing: signals.flatMap((s) => (open.has(s.id) ? [{ s, trade: open.get(s.id)! }] : [])),
    fresh: rest.filter((s) => !closed.has(s.id)),
    finished: rest.filter((s) => closed.has(s.id)),
  };
}
