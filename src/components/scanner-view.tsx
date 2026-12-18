"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { addWatchAction } from "@/app/(desk)/scan-actions";
import { filterHits, planLink, SETUP_LABEL, staleReason, type ScanFilter } from "@/lib/scan";
import type { ScanHit, ScanRun } from "@/lib/types";
import type { Quote } from "@/lib/market/types";
import { price } from "@/lib/format";
import { earningsLabel } from "@/lib/calendar";
import { IST, NY, formatIn, nyTimeToDate } from "@/lib/market-clock";

const n = (v: string) => (v.trim() === "" ? null : Number(v));
const compact = (v: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);

function WatchButton({ hit, watched }: { hit: ScanHit; watched: boolean }) {
  const [done, setDone] = useState(watched);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  if (done) return <span className="text-xs text-muted">On watchlist</span>;
  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await addWatchAction(hit.symbol, SETUP_LABEL[hit.setups[0]] ?? null, "scanner");
            if (r.ok) setDone(true);
            else setMsg(r.message);
          })
        }
        className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-muted transition-colors hover:border-accent/50 hover:text-ink disabled:opacity-50"
      >
        {pending ? "Adding…" : "Add to watchlist"}
      </button>
      {msg && <span role="alert" className="text-xs text-loss">{msg}</span>}
    </>
  );
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="num truncate text-sm">{children}</dd>
    </div>
  );
}

function HitRow({ hit, run, quote, today, watched, earnings }: { hit: ScanHit; run: ScanRun; quote: Quote | undefined; today: string; watched: boolean; earnings?: string }) {
  const stale = staleReason(hit, run, today, quote?.price ?? null);
  const report = earningsLabel(earnings, today);
  return (
    <li className="grid gap-3 py-4 md:grid-cols-[11rem_1fr_auto] md:items-center md:gap-6">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className={`font-display text-xl font-semibold tracking-tight ${stale ? "text-ink/70" : ""}`}>{hit.symbol}</span>
          {quote && <span className="num text-sm text-muted">{price(quote.price)}</span>}
        </div>
        <div className="truncate text-xs text-muted" title={`${hit.name}, ${hit.sector}`}>
          {hit.name}
        </div>
      </div>
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {hit.setups.map((s) => (
            <span key={s} className="rounded-full bg-accent/12 px-2 py-0.5 text-xs text-accent ring-1 ring-accent/25 ring-inset">
              {SETUP_LABEL[s] ?? s}
            </span>
          ))}
          <span className="rounded-full bg-panel-2 px-2 py-0.5 text-xs text-muted">{hit.sector}</span>
          {stale && <span className="rounded-full bg-warn/12 px-2 py-0.5 text-xs text-warn">Stale: {stale}</span>}
          {report && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs ${earnings === today ? "bg-loss/12 text-loss" : "bg-warn/12 text-warn"}`}
              title="From FMP's earnings calendar. The free plan does not say whether it is before the open or after the close."
            >
              {report}
            </span>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-4">
          {run.type === "orb" ? (
            <>
              <Figure label={`Closed at ${hit.at} ET`}>{price(hit.price)}</Figure>
              <Figure label="Range">
                {price(hit.orLow)}–{price(hit.orHigh)}
              </Figure>
              <Figure label="Over the range">{hit.pctOver?.toFixed(2)}%</Figure>
              <Figure label="Volume vs range">{hit.volRatio != null ? `${hit.volRatio.toFixed(1)}×` : "—"}</Figure>
            </>
          ) : (
            <>
              <Figure label={`Close ${hit.closeDate}`}>{price(hit.price)}</Figure>
              <Figure label="RSI">{hit.rsi != null ? hit.rsi.toFixed(0) : "—"}</Figure>
              <Figure label="Volume">{compact(hit.volume)}</Figure>
              <Figure label="Now">{quote ? price(quote.price) : "—"}</Figure>
            </>
          )}
        </dl>
      </div>
      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        <WatchButton hit={hit} watched={watched} />
        <Link href={planLink(hit, run.type)} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-bg transition-colors hover:bg-accent/85">
          Plan this
        </Link>
      </div>
    </li>
  );
}

function RunBlock({ title, run, empty, filter, quotes, today, watch, earnings }: { title: string; run: ScanRun | null; empty: string; filter: ScanFilter; quotes: Record<string, Quote>; today: string; watch: Set<string>; earnings: Record<string, string> }) {
  const hits = run ? filterHits(run.hits, filter, watch) : [];
  return (
    <section className="glass spotlight rounded-2xl p-5" aria-labelledby={`h-${title}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`h-${title}`} className="section-label">
          {title}
        </h2>
        {run && (
          <span className="num font-display text-sm text-muted">
            <span className="text-lg font-semibold text-ink">{hits.length}</span> {hits.length === 1 ? "match" : "matches"}
          </span>
        )}
      </div>
      {run ? (
        <>
          <p className="mt-1 text-xs text-muted">
            {run.hits.length} of {run.usable} usable charts matched{run.type === "orb" ? ` by ${run.cutoff ?? formatIn(new Date(run.asOf), NY)} ET` : ""}. Scanned {run.scanned} of{" "}
            {run.requested} names{run.failed ? ` (${run.failed} had no data)` : ""} on {run.tradingDate}
            {run.finishedAt && `, finished ${new Date(run.finishedAt).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })} ET`}.
            {run.note?.startsWith("Demo") && <span className="text-warn"> Demo data, made up.</span>}
          </p>
          {hits.length ? (
            <ul className="mt-2 divide-y divide-line/70">
              {hits.map((h) => (
                <HitRow key={h.symbol} hit={h} run={run} quote={quotes[h.symbol]} today={today} watched={watch.has(h.symbol)} earnings={earnings[h.symbol]} />
              ))}
            </ul>
          ) : (
            <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{run.hits.length ? "No hit passes the filters." : "No chart matched."}</p>
          )}
        </>
      ) : (
        <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

export function ScannerView({ orb, daily, quotes, today, watch, sectors, earnings = {} }: { orb: ScanRun | null; daily: ScanRun | null; quotes: Record<string, Quote>; today: string; watch: string[]; sectors: string[]; earnings?: Record<string, string> }) {
  const [minPrice, setMinPrice] = useState("5");
  const [minVolume, setMinVolume] = useState("");
  const [sector, setSector] = useState("");
  const [setup, setSetup] = useState("");
  const [watchOnly, setWatchOnly] = useState(false);
  const filter: ScanFilter = { minPrice: n(minPrice), minVolume: n(minVolume), sector, watchOnly, setup };
  const watchSet = new Set(watch);
  return (
    <div className="grid gap-4">
      <fieldset className="grid grid-cols-2 gap-3 glass rounded-2xl p-4 sm:grid-cols-5">
        <legend className="sr-only">Filters</legend>
        <label className="grid gap-1 text-xs text-muted">
          Min price
          <input type="number" min="0" step="1" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} className="num text-sm" />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          Min volume
          <input type="number" min="0" step="100000" value={minVolume} onChange={(e) => setMinVolume(e.target.value)} placeholder="any" className="num text-sm" />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          Sector
          <select value={sector} onChange={(e) => setSector(e.target.value)} className="text-sm">
            <option value="">All</option>
            {sectors.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted">
          Setup
          <select value={setup} onChange={(e) => setSetup(e.target.value)} className="text-sm">
            <option value="">All</option>
            {Object.entries(SETUP_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input type="checkbox" checked={watchOnly} onChange={(e) => setWatchOnly(e.target.checked)} />
          My watchlist only
        </label>
      </fieldset>
      <RunBlock title="Opening-range breakouts" run={orb} empty={`No opening-range scan today yet. The worker runs it at 9:50 ET (${formatIn(nyTimeToDate(today, 590), IST)} IST), then every 5 minutes until the entry window closes.`} filter={filter} quotes={quotes} today={today} watch={watchSet} earnings={earnings} />
      <RunBlock title="Pre-market setups (daily closes)" run={daily} empty={`No pre-market scan yet. The worker runs it once each trading day from 7:00 ET (${formatIn(nyTimeToDate(today, 420), IST)} IST).`} filter={filter} quotes={quotes} today={today} watch={watchSet} earnings={earnings} />
      <p className="text-xs text-muted">
        A scan is a list of charts that match a rule, not a list of stocks to buy. A hit goes stale once the price moves on: a breakout 1% past its close or back
        inside its range, a daily setup 3% from its close. Bars are 5-minute bars, never tick by tick.
      </p>
    </div>
  );
}
