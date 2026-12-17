"use client";

import { useEffect, useState } from "react";
import { IST, NY, formatIn, marketClock, nyClockTime } from "@/lib/market-clock";

/** Re-renders every `ms`; null until mounted so server and client agree. */
export function useNow(ms: number): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = setInterval(tick, ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function until(from: Date, to: Date): string {
  const min = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

export function MarketClockCard() {
  const now = useNow(15_000);
  if (!now) return <div className="h-[72px]" aria-hidden />;
  const c = marketClock(now);
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <span
        className={`rounded-full px-2.5 py-1 text-xs font-semibold ${c.open ? "bg-gain/15 text-gain" : "bg-panel-2 text-muted"}`}
      >
        {c.open ? "Market open" : c.holiday ? "Closed: holiday" : "Market closed"}
        {c.earlyClose && " · early close 13:00 ET"}
      </span>
      <span className="num text-sm">
        <span className="text-muted">New York</span> {formatIn(now, NY)}
      </span>
      <span className="num text-sm">
        <span className="text-muted">IST</span> {formatIn(now, IST)}
      </span>
      <span className="num text-sm text-muted">
        {c.open
          ? `Closes in ${until(now, c.nextClose)} (${formatIn(c.nextClose, IST)} IST)`
          : `Opens in ${until(now, c.nextOpen)}, ${formatIn(c.nextOpen, IST, true)} IST`}
      </span>
    </div>
  );
}

export function FlatByCountdown({ flatBy }: { flatBy: string }) {
  const now = useNow(15_000);
  if (!now) return <span className="num text-muted">—</span>;
  const at = nyClockTime(now, flatBy);
  const left = at.getTime() - now.getTime();
  const urgent = left <= 15 * 60_000;
  return (
    <span className={`num font-semibold ${left <= 0 ? "text-loss" : urgent ? "text-warn" : ""}`}>
      {left <= 0 ? "Past flat-by: close now" : `${until(now, at)} to flat-by`}
      <span className="ml-1 text-xs font-normal text-muted">
        ({flatBy} ET · {formatIn(at, IST)} IST)
      </span>
    </span>
  );
}
