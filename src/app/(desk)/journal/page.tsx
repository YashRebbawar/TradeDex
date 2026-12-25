import type { Metadata } from "next";
import { ownerOnly } from "@/lib/access";
import { Suspense } from "react";
import { getDesk } from "@/lib/data";
import { entrySlippage, exitSlippage, filterTrades, readFilter, type JournalFilter } from "@/lib/journal";
import { summarize } from "@/lib/review";
import { NY, formatIn } from "@/lib/market-clock";
import { holdTime, pct, price, rMultiple, tone } from "@/lib/format";
import { Empty, LoadingBlock, PageHeader, Panel, Result } from "@/components/ui";
import { NotesForm } from "@/components/notes-form";
import { ReviewToggle } from "@/components/review-toggle";
import { GATE_REVIEWED, liveGate } from "@/lib/weekly";

export const metadata: Metadata = { title: "Journal" };

const SETUPS = [
  "opening-range breakout",
  "20-day breakout",
  "bull flag",
  "reclaimed 20-day average",
  "oversold bounce",
  "level",
  "unplanned",
];

export default function JournalPage({ searchParams }: PageProps<"/journal">) {
  return (
    <Suspense fallback={<><PageHeader title="Journal" /><LoadingBlock /></>}>
      {searchParams.then((sp) => (
        <Journal filter={readFilter(sp)} query={new URLSearchParams(sp as Record<string, string>).toString()} />
      ))}
    </Suspense>
  );
}

async function Journal({ filter, query }: { filter: JournalFilter; query: string }) {
  await ownerOnly();
  const now = new Date();
  const desk = await getDesk(now);
  const trades = filterTrades(desk.trades, filter);
  const s = summarize("shown", trades);
  const gate = liveGate(desk.trades, now);

  return (
    <>
      <PageHeader title="Journal">
        <a
          href={`/journal/export${query ? `?${query}` : ""}`}
          className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-panel-2"
        >
          Export CSV
        </a>
      </PageHeader>

      <Panel className="mb-4">
        <form className="grid grid-cols-2 gap-3 sm:grid-cols-7" role="search">
          <label className="col-span-2 grid gap-1 text-xs text-muted sm:col-span-2">
            Setup
            <select name="setup" defaultValue={filter.setup ?? ""}>
              <option value="">All setups</option>
              {SETUPS.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Symbol
            <input name="symbol" defaultValue={filter.symbol ?? ""} placeholder="IBIT" autoCapitalize="characters" />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Outcome
            <select name="outcome" defaultValue={filter.outcome ?? ""}>
              <option value="">All</option>
              <option value="win">Winners</option>
              <option value="loss">Losers</option>
              <option value="open">Open</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted">
            From
            <input type="date" name="from" defaultValue={filter.from ?? ""} />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            To
            <input type="date" name="to" defaultValue={filter.to ?? ""} />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Reviewed
            <select name="reviewed" defaultValue={filter.reviewed ?? ""}>
              <option value="">Any</option>
              <option value="no">Not yet</option>
              <option value="yes">Reviewed</option>
            </select>
          </label>
          <div className="col-span-2 flex gap-2 sm:col-span-7">
            <button className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-bg">Filter</button>
            <a href="/journal" className="rounded-md px-3 py-1.5 text-sm text-muted hover:text-ink">
              Clear
            </a>
          </div>
        </form>
      </Panel>

      <dl className="mb-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line/80 bg-line/60 sm:grid-cols-5">
        {[
          ["Trades", `${trades.length}`, `${s.trades} closed`, ""],
          ["Win rate", pct(s.winRate), "", ""],
          ["Average", rMultiple(s.avgR), "per closed trade", tone(s.avgR)],
          ["Total", rMultiple(s.totalR), "", tone(s.totalR)],
          ["Reviewed", `${gate.reviewed} of ${GATE_REVIEWED}`, "for the live gate", ""],
        ].map(([k, v, sub, cls]) => (
          <div key={k} className="bg-panel/70 px-4 py-3">
            <dt className="text-xs text-muted">{k}</dt>
            <dd className={`num mt-0.5 font-display text-xl font-semibold ${cls}`}>{v}</dd>
            {sub && <dd className="text-[11px] text-muted">{sub}</dd>}
          </div>
        ))}
      </dl>

      {trades.length === 0 ? (
        <Panel>
          <Empty>No trades match. Fills from the broker appear here within a minute of the worker&apos;s sync.</Empty>
        </Panel>
      ) : (
        <ul className="glass divide-y divide-line/70 overflow-hidden rounded-2xl">
          {trades.map((t) => {
            const inSlip = entrySlippage(t);
            const outSlip = exitSlippage(t);
            return (
              <li key={t.id}>
                <details className="group">
                  <summary
                    className={`relative grid cursor-pointer list-none grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-3 pl-5 pr-4 transition-colors hover:bg-panel-2/50 group-open:bg-panel-2/40 sm:grid-cols-[6.5rem_1fr_auto_auto]`}
                  >
                    <span
                      aria-hidden
                      className={`absolute inset-y-2 left-0 w-[3px] rounded-r-full ${
                        t.exitPrice === null ? "bg-accent" : (t.resultR ?? t.resultUsd ?? 0) > 0 ? "bg-gain" : (t.resultR ?? t.resultUsd ?? 0) < 0 ? "bg-loss" : "bg-muted"
                      }`}
                    />
                    <span className="num text-xs text-muted sm:text-sm">{t.date}</span>
                    <span className="col-start-1 row-start-2 sm:col-start-2 sm:row-start-1">
                      <span className="font-display text-base font-semibold">{t.symbol}</span>{" "}
                      <span className="text-sm text-muted">{t.setup}</span>
                      {!t.paper && <span className="ml-2 rounded-full bg-loss px-2 py-0.5 text-[11px] font-semibold text-bg">Live</span>}
                      {t.ruleBreaks.length > 0 && (
                        <span className="ml-2 rounded-full bg-loss/12 px-2 py-0.5 text-[11px] text-loss">Rule break</span>
                      )}
                      {t.reviewedAt && <span className="ml-2 rounded-full bg-panel-2 px-2 py-0.5 text-[11px] text-muted">Reviewed</span>}
                    </span>
                    <span className="hidden text-sm text-muted sm:inline">
                      {t.exitPrice === null
                        ? `since ${formatIn(new Date(t.enteredAt), NY)} ET`
                        : `${t.exitReason}, held ${holdTime(t.enteredAt, t.exitedAt)}`}
                    </span>
                    <span className="row-span-2 text-right sm:row-span-1">
                      {t.exitPrice === null ? <span className="text-sm text-accent">open</span> : <Result r={t.resultR} usd={t.resultUsd} />}
                    </span>
                  </summary>
                  <div className="grid gap-4 border-t border-line/70 bg-bg/30 px-5 py-4 md:grid-cols-2">
                    <dl className="num grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
                      {[
                        ["Shares", String(t.qty)],
                        ["Planned entry", price(t.plannedEntry)],
                        ["Entry", price(t.entryPrice)],
                        ["Stop", price(t.stop)],
                        ["Target", price(t.target)],
                        ["Exit", price(t.exitPrice)],
                        ["Entry slippage", inSlip === null ? "—" : `${inSlip > 0 ? "+" : ""}${inSlip.toFixed(2)}`],
                        ["Exit slippage", outSlip === null ? "—" : `${outSlip > 0 ? "+" : ""}${outSlip.toFixed(2)}`],
                        ["Entered", `${formatIn(new Date(t.enteredAt), NY)} ET`],
                      ].map(([k, v]) => (
                        <div key={k}>
                          <dt className="text-xs text-muted">{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                      <div className="col-span-3">
                        <dt className="text-xs text-muted">Rules</dt>
                        <dd className={t.ruleBreaks.length ? "text-loss" : "text-muted"}>
                          {t.ruleBreaks.length ? t.ruleBreaks.join(" · ") : t.rulesFollowed === null ? "Still open" : "All followed"}
                        </dd>
                      </div>
                      <div className="col-span-3 text-xs text-muted">
                        Slippage is $ per share against the plan; positive cost money. {t.paper ? "Paper trade." : "Live trade."}
                      </div>
                    </dl>
                    <div className="grid content-start gap-3">
                      <NotesForm id={t.id} notes={t.notes} mood={t.mood} />
                      {t.exitPrice !== null && <ReviewToggle id={t.id} reviewedAt={t.reviewedAt} symbol={t.symbol} />}
                    </div>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
