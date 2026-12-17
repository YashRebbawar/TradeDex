import { connection } from "next/server";
import { plannerContext } from "@/lib/desk/tickets";
import { PlannerForm, type PlannerPrefill, type SymbolContext } from "@/components/planner-form";
import { listNews, listWatchlist } from "@/lib/data/scan";

type Search = Record<string, string | string[] | undefined>;

const num = (v: unknown) => (typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? v : undefined);

/** Values a Scanner hit passes in the link ("Plan this"). Everything is re-checked on the server when the ticket is sent. */
function prefillFrom(q: Search): PlannerPrefill {
  const entryType = q.entryType === "limit" || q.entryType === "stop_limit" ? q.entryType : undefined;
  return {
    setup: typeof q.setup === "string" ? q.setup.slice(0, 60) : undefined,
    orHigh: num(q.orHigh),
    orLow: num(q.orLow),
    entry: num(q.entry),
    entryType,
  };
}

export async function Planner({ symbol, search = {} }: { symbol: string; search?: Search }) {
  await connection();
  const now = new Date();
  const [{ desk, day, nyDate, brokerKind }, watch] = await Promise.all([plannerContext(now), listWatchlist()]);
  const symbols = [...new Set([...watch.map((w) => w.symbol), ...(symbol ? [symbol] : [])])];
  const news = await listNews(symbols, new Date(now.getTime() - 2 * 86400_000).toISOString(), now);
  const context: Record<string, SymbolContext> = {};
  for (const s of symbols)
    context[s] = {
      earnings: watch.find((w) => w.symbol === s)?.nextEarnings ?? null,
      news: news
        .filter((n) => n.symbol === s || n.touches.includes(s))
        .map((n) => ({ title: n.title, url: n.url, tags: n.tags, publishedAt: n.publishedAt, important: n.important })),
    };
  return (
    <>
      {!brokerKind && (
        <p className="mb-4 rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">
          No Alpaca paper keys on the server: you can plan, but tickets cannot be sent and the range and replay cannot be loaded.
        </p>
      )}
      <PlannerForm initialSymbol={symbol} settings={desk.settings} day={day} brokerKind={brokerKind} prefill={prefillFrom(search)} context={context} today={nyDate} />
    </>
  );
}
