"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { liveResult } from "@/lib/btc";

type Quote = { price: number; high?: number | null; low?: number | null; change?: number | null };
type Live = { q: Quote | null; failed: boolean; still: boolean };

const EVERY_MS = 3_000;
const STILL_MS = 90_000; // no change for this long: the market is most likely closed
const LiveContext = createContext<Live>({ q: null, failed: false, still: false });
const fmt = (n: number, digits: number) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const money = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toFixed(2)}`;

/** One live price for everything on the page, from this app's own route. Asks only while the tab is visible. */
export function MarketLiveProvider({ url, children }: { url: string; children: React.ReactNode }) {
  const [live, setLive] = useState<Live>({ q: null, failed: false, still: false });
  useEffect(() => {
    let stop = false;
    let busy = false;
    let last: { price: number; since: number } | null = null;
    const tick = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
        const body = await r.json();
        if (!r.ok || typeof body.price !== "number") throw new Error();
        if (last?.price !== body.price) last = { price: body.price, since: Date.now() };
        if (!stop) setLive({ q: body, failed: false, still: Date.now() - last!.since > STILL_MS });
      } catch {
        // An old price must not pass for a live one.
        if (!stop) setLive({ q: null, failed: true, still: false });
      } finally {
        busy = false;
      }
    };
    tick();
    const id = setInterval(tick, EVERY_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [url]);
  return <LiveContext value={live}>{children}</LiveContext>;
}

/** The big number: the live price, or `fallback` (named by `fallbackName`) when TradingView does not answer. */
export function LivePrice({ fallback, fallbackName, digits = 0 }: { fallback: number | null; fallbackName: string; digits?: number }) {
  const { q, failed, still } = useContext(LiveContext);
  const price = q?.price ?? fallback;
  return (
    <div>
      <p className="flex items-center gap-2 text-xs text-muted">
        <span className={`size-2 rounded-full ${q && !still ? "bg-gain motion-safe:animate-pulse" : "bg-muted"}`} aria-hidden />
        {q ? (still ? "TradingView, price not moving. The market may be closed." : "Live, TradingView") : failed ? `Live price unavailable. ${fallbackName}:` : "Connecting to the live price"}
      </p>
      <p className="mt-2 font-display text-[2.6rem] font-semibold leading-none tracking-tight md:text-[3.6rem]">
        <span className="num">{price === null ? "–" : `$${fmt(price, 2)}`}</span>
      </p>
      <p className="mt-3 flex min-h-5 flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
        {q?.change != null && <span className={`num font-medium ${q.change >= 0 ? "text-gain" : "text-loss"}`}>{q.change >= 0 ? "+" : "−"}{Math.abs(q.change).toFixed(2)}% today</span>}
        {q?.high != null && <span>High <span className="num text-ink">{fmt(q.high, digits)}</span></span>}
        {q?.low != null && <span>Low <span className="num text-ink">{fmt(q.low, digits)}</span></span>}
      </p>
    </div>
  );
}

/** Where the live price sits between two levels, and how far it is from the one that matters now. */
export function LevelRange({ low, high, lowName, highName, watch, none, past, last, digits = 0, buyLow = false }: {
  low: number; high: number; lowName: string; highName: string; watch: "low" | "high" | null;
  /** Shown when neither level counts, and when price is already past the watched one. */
  none: string; past: string; last: number | null; digits?: number;
  /** The low level is where buys set up (support), not where sells do. */
  buyLow?: boolean;
}) {
  const { q } = useContext(LiveContext);
  const p = q?.price ?? last;
  const at = p === null ? null : Math.min(100, Math.max(0, ((p - low) / Math.max(high - low, 0.01)) * 100));
  const away = p === null || !watch ? null : watch === "high" ? high - p : p - low;
  return (
    <div>
      <div className={`relative h-2 rounded-full via-panel-2 ${buyLow ? "bg-gradient-to-l" : "bg-gradient-to-r"} from-loss/50 to-gain/50`}>
        {at !== null && <span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-bg transition-[left] duration-500 motion-reduce:transition-none" style={{ left: `${at}%` }} />}
      </div>
      <div className="mt-2 flex justify-between text-xs">
        <span className="text-muted">{lowName} <span className="num font-medium text-ink">{fmt(low, digits)}</span></span>
        <span className="text-muted">{highName} <span className="num font-medium text-ink">{fmt(high, digits)}</span></span>
      </div>
      <p className="mt-2 text-sm">
        {away === null ? none : away > 0 ? <>Price is <span className="num font-semibold">${fmt(away, digits)}</span> from the {(watch === "high" ? highName : lowName).toLowerCase()}.</> : past}
      </p>
    </div>
  );
}

/** Minutes and seconds until this timeframe's candle closes. */
export function CandleCountdown({ minutes }: { minutes: number }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const step = minutes * 60;
    const tick = () => setLeft(step - (Math.floor(Date.now() / 1000) % step));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [minutes]);
  const p = (n: number) => String(n).padStart(2, "0");
  return <span className="num">{left === null ? "–" : `${left >= 3600 ? `${Math.floor(left / 3600)}:` : ""}${p(Math.floor((left % 3600) / 60))}:${p(left % 60)}`}</span>;
}

/** An open signal as a line from its stop to its last target, with the live price moving along it. */
export function SignalLive({ s, last, units, digits = 0 }: {
  s: { side: "buy" | "sell"; entry: number; stop: number; targets: number[]; risk: number; spread: number };
  last: number | null;
  /** Dollars per $1 of price movement at 0.01 lot. */
  units: number;
  digits?: number;
}) {
  const { q } = useContext(LiveContext);
  const price = q?.price ?? last;
  const now = price === null ? null : liveResult(s, price, units);
  const rs = s.targets.map((t) => Math.abs(t - s.entry) / s.risk);
  const end = rs[rs.length - 1];
  const pos = (r: number) => Math.min(100, Math.max(0, ((r + 1) / (end + 1)) * 100));
  const marks: [string, number, number][] = [["Stop", s.stop, -1], ["Entry", s.entry, 0], ...s.targets.map((t, i): [string, number, number] => [`Target ${i + 1}`, t, rs[i]])];
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm text-muted">
          {q ? "Price now" : "Last price"} <span className="num font-semibold text-ink">{price === null ? "–" : fmt(price, digits)}</span>
        </p>
        {now && (
          <p className={`num text-xl font-semibold ${now.usd >= 0 ? "text-gain" : "text-loss"}`}>
            {money(now.usd)} <span className="text-sm font-normal text-muted">{now.r >= 0 ? "+" : "−"}{Math.abs(now.r).toFixed(2)}x risk</span>
          </p>
        )}
      </div>
      <div className="relative mt-4 h-2.5 rounded-full bg-panel-2">
        <span className="absolute inset-y-0 left-0 rounded-l-full bg-loss/50" style={{ width: `${pos(0)}%` }} />
        <span className="absolute inset-y-0 right-0 rounded-r-full bg-gain/30" style={{ left: `${pos(0)}%` }} />
        {marks.slice(1, -1).map(([label, , r]) => <span key={label} className="absolute inset-y-0 w-0.5 bg-bg" style={{ left: `${pos(r)}%` }} />)}
        {now && <span className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-bg transition-[left] duration-500 motion-reduce:transition-none" style={{ left: `${pos(now.r)}%` }} />}
      </div>
      <div className="relative mt-2 h-4 text-xs sm:h-9">
        {marks.map(([label, n, r]) => (
          <span key={label} className={`absolute ${r === -1 ? "text-left" : r === end ? "-translate-x-full text-right" : "-translate-x-1/2 text-center"}`} style={{ left: `${pos(r)}%` }}>
            <span className="block whitespace-nowrap text-muted">{label}</span>
            <span className="num hidden font-medium sm:inline">{fmt(n, digits)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
