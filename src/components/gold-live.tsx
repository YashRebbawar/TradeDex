"use client";

import { useEffect, useState } from "react";

type Quote = { price: number; bid: number | null; ask: number | null; at: string; source: string };

const EVERY_MS = 10_000;

/** The live price beside the candle close, so the two can be compared with a chart. Polls only while the tab is visible. */
export function GoldLivePrice({ close }: { close: number | null }) {
  const [q, setQ] = useState<Quote | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/gold/live", { cache: "no-store" });
        const body = await r.json();
        if (stop) return;
        if (r.ok && typeof body.price === "number") {
          setQ(body);
          setErr(false);
        } else setErr(true);
      } catch {
        if (!stop) setErr(true);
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
  if (!q) return err ? <p className="mt-2 text-xs text-muted">Live price unavailable right now.</p> : null;
  const diff = close !== null ? q.price - close : null;
  const spread = q.bid !== null && q.ask !== null ? q.ask - q.bid : null;
  return (
    <p className="mt-2 text-sm" aria-live="polite">
      <span className="text-muted">Live </span>
      <span className="num font-semibold">{q.price.toFixed(2)}</span>
      {diff !== null && (
        <span className={`num ml-1.5 ${diff >= 0 ? "text-gain" : "text-loss"}`}>
          ({diff >= 0 ? "+" : ""}
          {diff.toFixed(2)} since the close)
        </span>
      )}
      <span className="ml-1.5 text-xs text-muted">
        {q.source}
        {spread !== null && <>, spread <span className="num">{spread.toFixed(2)}</span></>}
      </span>
    </p>
  );
}
