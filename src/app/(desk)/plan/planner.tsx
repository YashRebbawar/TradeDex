import { ownerOnly } from "@/lib/access";
import { connection } from "next/server";
import { plannerContext } from "@/lib/desk/tickets";
import { PlannerForm, type PlannerPrefill, type SymbolContext } from "@/components/planner-form";
import { listNews, listWatchlist } from "@/lib/data/scan";
import { nextEarnings } from "@/lib/data/calendars";
import { nextDate } from "@/lib/calendar";
import { ImportPlan } from "@/components/import-plan";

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
    stop: num(q.stop),
    target: num(q.target),
    flatBy: typeof q.flatBy === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(q.flatBy) ? q.flatBy : undefined,
    fromPlan: typeof q.fromPlan === "string" && /^[0-9a-f-]{36}$/i.test(q.fromPlan) ? q.fromPlan : undefined,
  };
}

export async function Planner({ symbol, search = {} }: { symbol: string; search?: Search }) {
  await connection();
  await ownerOnly();
  const now = new Date();
  const [{ desk, day, nyDate, brokerKind }, watch] = await Promise.all([plannerContext(now), listWatchlist()]);
  const symbols = [...new Set([...watch.map((w) => w.symbol), ...(symbol ? [symbol] : [])])];
  const [news, fmp] = await Promise.all([
    listNews(symbols, new Date(now.getTime() - 2 * 86400_000).toISOString(), now),
    nextEarnings(nyDate, symbols).catch(() => ({}) as Record<string, string>),
  ]);
  const context: Record<string, SymbolContext> = {};
  for (const s of symbols)
    context[s] = {
      earnings: nextDate(nyDate, watch.find((w) => w.symbol === s)?.nextEarnings, fmp[s]),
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
      {search.imported === "1" ? (
        <p role="status" className="mb-4 rounded-md border border-gain/30 bg-gain/10 px-3 py-2 text-sm text-gain">
          Plan saved. A trade you place with your skills for {symbol} will now show its setup, stop and target in the Journal. To have the desk
          send it instead, check the ticket below and send it.
        </p>
      ) : (
        <div className="mb-4">
          <ImportPlan />
        </div>
      )}
      <PlannerForm initialSymbol={symbol} settings={desk.settings} day={day} brokerKind={brokerKind} prefill={prefillFrom(search)} context={context} today={nyDate} />
    </>
  );
}
