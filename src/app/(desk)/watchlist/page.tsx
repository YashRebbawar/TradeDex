import type { Metadata } from "next";
import { ownerOnly } from "@/lib/access";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { Empty, LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { AddWatchForm, MarkSeen, RemoveWatch, WatchEdit } from "@/components/watchlist-ui";
import { listNews, listWatchlist } from "@/lib/data/scan";
import { nextEarnings } from "@/lib/data/calendars";
import { earningsLabel, nextDate } from "@/lib/calendar";
import { formatIn, NY, zonedParts } from "@/lib/market-clock";
import { marketData } from "@/lib/market";
import type { Quote } from "@/lib/market/types";
import type { NewsItem } from "@/lib/types";
import { price } from "@/lib/format";
import { isDemo } from "@/lib/data";

export const metadata: Metadata = { title: "Watchlist" };

/** A stock this far from yesterday's close is flagged MOVING. */
const MOVE_PCT = 3;

export default function WatchlistPage() {
  return (
    <>
      <PageHeader title="Watchlist and news" />
      <Suspense fallback={<LoadingBlock />}>
        <WatchlistContent />
      </Suspense>
    </>
  );
}

async function WatchlistContent() {
  await connection();
  await ownerOnly();
  const now = new Date();
  const today = zonedParts(now).date;
  const watch = await listWatchlist();
  const symbols = watch.map((w) => w.symbol);
  const md = marketData();
  let quotes: Record<string, Quote> = {};
  let quoteError = "";
  if (md && symbols.length) {
    try {
      quotes = await md.quotes(symbols);
    } catch (e) {
      quoteError = e instanceof Error ? e.message : "Prices could not be loaded.";
    }
  }
  const [news, fmp] = await Promise.all([
    listNews(symbols, new Date(now.getTime() - 3 * 86400_000).toISOString(), now),
    nextEarnings(today, symbols).catch(() => ({}) as Record<string, string>),
  ]);
  const newsFor = (s: string) => news.filter((n) => n.symbol === s || n.touches.includes(s));

  return (
    <div className="grid gap-4">
      <Panel>
        <AddWatchForm />
        <p className="mt-2 text-xs text-muted">
          The worker reads headlines (Alpaca news) and SEC 8-K filings for these tickers, your open positions and today&apos;s plans every 15 minutes from 7:00 to
          16:30 ET. Each story appears once. Earnings dates fill in by themselves once a day from FMP&apos;s calendar (mostly larger companies); a date you type
          stays until it has passed.{isDemo() && <span className="text-warn"> Demo mode: prices and news are made up.</span>}
        </p>
      </Panel>
      {quoteError && <p className="text-sm text-warn">Prices: {quoteError}</p>}
      {watch.length === 0 ? (
        <Panel>
          <Empty>
            Nothing on the watchlist. Add a ticker above, or use <Link href="/scanner" className="underline">Add to watchlist</Link> on a scanner hit.
          </Empty>
        </Panel>
      ) : (
        watch.map((w) => {
          const q = quotes[w.symbol];
          const move = q?.prevClose ? (q.price / q.prevClose - 1) * 100 : null;
          const items = newsFor(w.symbol);
          const next = nextDate(today, w.nextEarnings, fmp[w.symbol]);
          const earningsToday = next === today;
          const report = earningsToday ? null : earningsLabel(next, today);
          return (
            <section key={w.id} className="glass spotlight rounded-2xl p-5" aria-label={w.symbol}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="flex flex-wrap items-baseline gap-2">
                  <span className="text-lg font-semibold">{w.symbol}</span>
                  {w.setupTag && <span className="text-xs text-muted">{w.setupTag} · from the scanner</span>}
                  {report && <span className="rounded-full bg-warn/15 px-2 text-[11px] font-medium text-warn">{report}</span>}
                  {move !== null && Math.abs(move) >= MOVE_PCT && (
                    <span className="rounded-full bg-warn/15 px-2 text-[11px] font-medium text-warn">Moving</span>
                  )}
                </h2>
                <div className="flex items-center gap-2">
                  <Link href={`/plan/${encodeURIComponent(w.symbol)}`} className="rounded-md bg-accent px-2 py-1 text-xs font-semibold text-bg">
                    Plan this
                  </Link>
                  <RemoveWatch id={w.id} symbol={w.symbol} />
                </div>
              </div>
              <p className="num mt-1 text-sm">
                {q ? (
                  <>
                    {price(q.price)}{" "}
                    {move !== null && (
                      <span className={move >= 0 ? "text-gain" : "text-loss"}>
                        {move >= 0 ? "+" : ""}
                        {move.toFixed(2)}%
                      </span>
                    )}{" "}
                    <span className="text-muted">
                      vs yesterday&apos;s close {price(q.prevClose)} · as of {formatIn(new Date(q.at), NY)} ET
                    </span>
                  </>
                ) : (
                  <span className="text-muted">No price{md ? "" : ": no market data keys on the server"}.</span>
                )}
              </p>
              {earningsToday && (
                <p className="mt-2 rounded-md border border-loss/40 bg-loss/10 px-3 py-2 text-sm text-loss">
                  Earnings today: when the report lands, the price can jump past any stop.
                </p>
              )}
              <div className="mt-3">
                <WatchEdit id={w.id} nextEarnings={w.nextEarnings} note={w.note} />
              </div>
              <NewsList items={items} />
            </section>
          );
        })
      )}
      <p className="text-xs text-muted">
        Headlines are leads, not facts: open the story or the filing before you rely on it. An 8-K is what the company told the SEC. Marked{" "}
        <span className="text-warn">!</span>: earnings results, officer changes, impairments, delisting notices, restatements, bankruptcy or a cyber incident.
      </p>
    </div>
  );
}

function NewsList({ items }: { items: NewsItem[] }) {
  if (!items.length) return <p className="mt-3 text-sm text-muted">No headlines or filings in the last 3 days.</p>;
  const unseen = items.filter((i) => !i.seen).map((i) => i.id);
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="section-label">News, newest first</h3>
        <MarkSeen ids={unseen} />
      </div>
      <ul className="grid gap-2">
        {items.slice(0, 8).map((n) => (
          <li key={n.id} className="text-sm">
            {!n.seen && <span className="mr-1 rounded-full bg-accent/15 px-1.5 text-[10px] font-medium text-accent">new</span>}
            {n.important && <span className="mr-1 font-bold text-warn">!</span>}
            <a href={n.url} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-2 hover:decoration-ink">
              {n.title}
            </a>
            <span className="block text-xs text-muted">
              {n.kind === "filing" ? `${n.form ?? "Filing"} · ` : ""}
              {n.source} · {formatIn(new Date(n.publishedAt), NY, true)} ET
              {n.tags.length > 0 && <> · {n.tags.join(", ")}</>}
              {n.touches.length > 1 && <> · also {n.touches.filter((t) => t !== n.symbol).join(", ")}</>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
