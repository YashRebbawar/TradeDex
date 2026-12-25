"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { liveResult, type BtcSignal } from "@/lib/btc";

type Quote = { price: number; high: number | null; low: number | null; change: number | null; at: string };
type Live = { q: Quote | null; failed: boolean };

const EVERY_MS = 3_000;
const LiveContext = createContext<Live>({ q: null, failed: false });
const whole = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const money = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toFixed(2)}`;

/** One live price for everything on the page. Asks only while the tab is visible. */
export function BtcLiveProvider({ children }: { children: React.ReactNode }) {
  const [live, setLive] = useState<Live>({ q: null, failed: false });
  useEffect(() => {
    let stop = false;
    let busy = false;
    const tick = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const r = await fetch("/btc/live", { cache: "no-store", signal: AbortSignal.timeout(8_000) });
        const body = await r.json();
        if (!r.ok || typeof body.price !== "number") throw new Error();
        if (!stop) setLive({ q: body, failed: false });
      } catch {
        // An old price must not pass for a live one.
        if (!stop) setLive({ q: null, failed: true });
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
  }, []);
  return <LiveContext value={live}>{children}</LiveContext>;
}

/** The big number: the live price, or the broker's last one when TradingView does not answer. */
export function BtcPrice({ broker }: { broker: number | null }) {
  const { q, failed } = useContext(LiveContext);
  const price = q?.price ?? broker;
  return (
    <div>
      <p className="flex items-center gap-2 text-xs text-muted">
        <span className={`size-2 rounded-full ${q ? "bg-gain motion-safe:animate-pulse" : "bg-muted"}`} aria-hidden />
        {q ? "Live, TradingView" : failed ? "Live price unavailable. Broker's last price:" : "Connecting to the live price"}
      </p>
      <p className="mt-2 font-display text-[2.6rem] font-semibold leading-none tracking-tight md:text-[3.6rem]">
        <span className="num">{price === null ? "–" : `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</span>
      </p>
      <p className="mt-3 flex min-h-5 flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
        {q?.change != null && <span className={`num font-medium ${q.change >= 0 ? "text-gain" : "text-loss"}`}>{q.change >= 0 ? "+" : "−"}{Math.abs(q.change).toFixed(2)}% today</span>}
        {q?.high != null && <span>High <span className="num text-ink">{whole(q.high)}</span></span>}
        {q?.low != null && <span>Low <span className="num text-ink">{whole(q.low)}</span></span>}
      </p>
    </div>
  );
}

/** Where the live price sits between the two breakout levels. */
export function BtcRange({ low, high, trend, last }: { low: number; high: number; trend: "up" | "down" | "flat"; last: number | null }) {
  const { q } = useContext(LiveContext);
  const p = q?.price ?? last;
  const at = p === null ? null : Math.min(100, Math.max(0, ((p - low) / Math.max(high - low, 0.01)) * 100));
  const level = trend === "up" ? high : trend === "down" ? low : null;
  const away = p !== null && level !== null ? (trend === "up" ? level - p : p - level) : null;
  return (
    <div>
      <div className="relative h-2 rounded-full bg-gradient-to-r from-loss/50 via-panel-2 to-gain/50">
        {at !== null && <span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-bg transition-[left] duration-500 motion-reduce:transition-none" style={{ left: `${at}%` }} />}
      </div>
      <div className="mt-2 flex justify-between text-xs">
        <span className="text-muted">Sell level <span className="num font-medium text-ink">{whole(low)}</span></span>
        <span className="text-muted">Buy level <span className="num font-medium text-ink">{whole(high)}</span></span>
      </div>
      <p className="mt-2 text-sm">
        {away === null
          ? "No clear trend, so neither level counts now."
          : away > 0
            ? <>Price is <span className="num font-semibold">${whole(away)}</span> from the {trend === "up" ? "buy" : "sell"} level.</>
            : `Price is past the ${trend === "up" ? "buy" : "sell"} level. The candle must close there.`}
      </p>
    </div>
  );
}

/** Minutes and seconds until this timeframe's candle closes. */
export function BtcCountdown({ minutes }: { minutes: number }) {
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

/** The open signal as a line from its stop to its last target, with the live price moving along it. */
export function BtcSignalLive({ s, last }: { s: Pick<BtcSignal, "side" | "entry" | "stop" | "tp" | "risk" | "spread">; last: number | null }) {
  const { q } = useContext(LiveContext);
  const price = q?.price ?? last;
  const now = price === null ? null : liveResult(s, price);
  const pos = (r: number) => Math.min(100, Math.max(0, ((r + 1) / 5) * 100));
  const marks: [string, number, number][] = [["Stop", s.stop, -1], ["Entry", s.entry, 0], ["Target 1", s.tp[0], 1.5], ["Target 2", s.tp[1], 2.5], ["Target 3", s.tp[2], 4]];
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm text-muted">
          Price now <span className="num font-semibold text-ink">{price === null ? "–" : whole(price)}</span>
        </p>
        {now && (
          <p className={`num text-xl font-semibold ${now.usd >= 0 ? "text-gain" : "text-loss"}`}>
            {money(now.usd)} <span className="text-sm font-normal text-muted">{now.r >= 0 ? "+" : "−"}{Math.abs(now.r).toFixed(2)}x risk</span>
          </p>
        )}
      </div>
      <div className="relative mt-4 h-2.5 rounded-full bg-panel-2">
        <span className="absolute inset-y-0 left-0 w-1/5 rounded-l-full bg-loss/50" />
        <span className="absolute inset-y-0 left-1/5 right-0 rounded-r-full bg-gain/30" />
        {marks.slice(1, 4).map(([label, , r]) => <span key={label} className="absolute inset-y-0 w-0.5 bg-bg" style={{ left: `${pos(r)}%` }} />)}
        {now && <span className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-bg transition-[left] duration-500 motion-reduce:transition-none" style={{ left: `${pos(now.r)}%` }} />}
      </div>
      <div className="relative mt-2 h-9 text-xs">
        {marks.map(([label, n, r]) => (
          <span key={label} className={`absolute ${r === -1 ? "text-left" : r === 4 ? "-translate-x-full text-right" : "-translate-x-1/2 text-center"}`} style={{ left: `${pos(r)}%` }}>
            <span className="block whitespace-nowrap text-muted">{label}</span>
            <span className="num font-medium">{whole(n)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
