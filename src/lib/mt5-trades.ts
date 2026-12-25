import type { Mt5Trade } from "@/lib/data/gold";
import type { ChartTrade } from "@/components/mt5-chart";

/** The trades MT5 really placed, open ones first, then the latest closed. */
export function chartTrades(trades: Mt5Trade[], max = 12): ChartTrade[] {
  const placed = trades.flatMap((t): ChartTrade[] =>
    (t.status === "open" || t.status === "closed") && t.entry !== null && t.openedAt
      ? [{ id: t.id, side: t.side, frame: t.timeframe ?? "5min", open: t.status === "open", lots: t.lots ?? 0.01, entry: t.entry, stop: t.sl, target: t.tp, openedAt: t.openedAt, closedAt: t.closedAt, exit: t.exit, profit: t.profit }]
      : [],
  );
  return placed.sort((a, b) => Number(b.open) - Number(a.open) || b.openedAt.localeCompare(a.openedAt)).slice(0, max);
}
