"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { addWatchAction } from "@/app/(desk)/scan-actions";
import { filterHits, planLink, SETUP_LABEL, staleReason, type ScanFilter } from "@/lib/scan";
import type { ScanHit, ScanRun } from "@/lib/types";
import type { Quote } from "@/lib/market/types";
import { price } from "@/lib/format";
import { NY, formatIn } from "@/lib/market-clock";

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
        className="rounded-md border border-line px-2 py-1 text-xs hover:bg-panel-2 disabled:opacity-50"
      >
        {pending ? "Adding…" : "Add to watchlist"}
      </button>
      {msg && <span role="alert" className="text-xs text-loss">{msg}</span>}
    </>
  );
}

function HitRow({ hit, run, quote, today, watched }: { hit: ScanHit; run: ScanRun; quote: Quote | undefined; today: string; watched: boolean }) {
  const stale = staleReason(hit, run, today, quote?.price ?? null);
  return (
    <li className={`grid gap-2 py-3 sm:grid-cols-[1fr_auto] sm:items-center ${stale ? "opacity-60" : ""}`}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold">{hit.symbol}</span>
          <span className="truncate text-xs text-muted">{hit.name} · {hit.sector}</span>
          {stale && <span className="rounded bg-warn/15 px-1.5 text-[11px] font-medium text-warn uppercase">stale · {stale}</span>}
        </p>
        <p className="num mt-0.5 text-sm text-muted">
          {hit.setups.map((s) => SETUP_LABEL[s] ?? s).join(", ")}
          {run.type === "orb" ? (
            <>
              {" "}
              · closed {price(hit.price)} at {hit.at} ET · range {price(hit.orLow)}–{price(hit.orHigh)} · {hit.pctOver?.toFixed(2)}% over
              {hit.volRatio != null && <> · volume {hit.volRatio.toFixed(1)}× the range&apos;s bars</>}
            </>
          ) : (
            <>
              {" "}
              · close {price(hit.price)} on {hit.closeDate}
              {hit.rsi != null && <> · RSI {hit.rsi.toFixed(0)}</>} · volume {compact(hit.volume)}
            </>
          )}
          {quote && <> · now {price(quote.price)}</>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <WatchButton hit={hit} watched={watched} />
        <Link href={planLink(hit, run.type)} className="rounded-md bg-accent px-2 py-1 text-xs font-semibold text-bg">
          Plan this
        </Link>
      </div>
    </li>
  );
}

function RunBlock({ title, run, empty, filter, quotes, today, watch }: { title: string; run: ScanRun | null; empty: string; filter: ScanFilter; quotes: Record<string, Quote>; today: string; watch: Set<string> }) {
  const hits = run ? filterHits(run.hits, filter, watch) : [];
  return (
    <section className="rounded-xl border border-line bg-panel p-4" aria-labelledby={`h-${title}`}>
      <h2 id={`h-${title}`} className="text-xs font-medium tracking-wide text-muted uppercase">
        {title}
      </h2>
      {run ? (
        <>
          <p className="mt-2 text-sm">
            {run.hits.length} of {run.usable} usable charts matched{run.type === "orb" ? ` by ${run.cutoff ?? formatIn(new Date(run.asOf), NY)} ET` : ""}. Scanned {run.scanned} of{" "}
            {run.requested} names{run.failed ? ` (${run.failed} had no data)` : ""} on {run.tradingDate}
            {run.finishedAt && `, finished ${new Date(run.finishedAt).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })} ET`}.
            {run.note?.startsWith("Demo") && <span className="text-warn"> Demo data, made up.</span>}
          </p>
          {hits.length ? (
            <ul className="divide-y divide-line">
              {hits.map((h) => (
                <HitRow key={h.symbol} hit={h} run={run} quote={quotes[h.symbol]} today={today} watched={watch.has(h.symbol)} />
              ))}
            </ul>
          ) : (
            <p className="py-4 text-sm text-muted">{run.hits.length ? "No hit passes the filters." : "No chart matched."}</p>
          )}
        </>
      ) : (
        <p className="py-4 text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

export function ScannerView({ orb, daily, quotes, today, watch, sectors }: { orb: ScanRun | null; daily: ScanRun | null; quotes: Record<string, Quote>; today: string; watch: string[]; sectors: string[] }) {
  const [minPrice, setMinPrice] = useState("5");
  const [minVolume, setMinVolume] = useState("");
  const [sector, setSector] = useState("");
  const [setup, setSetup] = useState("");
  const [watchOnly, setWatchOnly] = useState(false);
  const filter: ScanFilter = { minPrice: n(minPrice), minVolume: n(minVolume), sector, watchOnly, setup };
  const watchSet = new Set(watch);
  return (
    <div className="grid gap-4">
      <fieldset className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-panel p-4 sm:grid-cols-5">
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
      <RunBlock title="Opening-range breakouts" run={orb} empty="No opening-range scan today yet. The worker runs it at 9:50 ET, then every 5 minutes until the entry window closes." filter={filter} quotes={quotes} today={today} watch={watchSet} />
      <RunBlock title="Pre-market setups (daily closes)" run={daily} empty="No pre-market scan yet. The worker runs it once each trading day from 7:00 ET." filter={filter} quotes={quotes} today={today} watch={watchSet} />
      <p className="text-xs text-muted">
        A scan is a list of charts that match a rule, not a list of stocks to buy. A hit goes stale once the price moves on: a breakout 1% past its close or back
        inside its range, a daily setup 3% from its close. Bars are 5-minute bars, never tick by tick.
      </p>
    </div>
  );
}
