"use client";

import { useState, useTransition } from "react";
import { setBtcFramesAction } from "@/app/(desk)/btc-account/actions";
import { BTC_FRAME, BTC_TIMEFRAMES, type BtcTimeframe } from "@/lib/btc";

/** One switch per timeframe, beside what the rules did there in the past. */
export function BtcFramesForm({ on }: { on: BtcTimeframe[] }) {
  const [picked, setPicked] = useState(on);
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const toggle = (tf: BtcTimeframe) => {
    const old = picked;
    const next = old.includes(tf) ? old.filter((x) => x !== tf) : [...old, tf];
    setPicked(next);
    start(async () => {
      const r = await setBtcFramesAction(next);
      setMessage(r);
      if (!r.ok) setPicked(old);
    });
  };
  return (
    <div className="grid gap-2">
      <ul className="divide-y divide-line">
        {BTC_TIMEFRAMES.map((tf) => {
          const { label, past } = BTC_FRAME[tf];
          const won = past.r > 0;
          return (
            <li key={tf}>
              <label className="flex cursor-pointer items-center justify-between gap-4 py-3">
                <span className="min-w-0 text-sm">
                  <span className="font-medium">{label}</span>
                  <span className="block text-xs text-muted">
                    Past test: <span className={won ? "text-gain" : "text-loss"}>{won ? "made" : "lost"} {Math.abs(past.r * 100).toFixed(0)} cents per $1 risked</span>, over{" "}
                    {past.trades.toLocaleString("en-US")} trades
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-muted">
                  {picked.includes(tf) ? "Traded" : "Signal only"}
                  <input type="checkbox" checked={picked.includes(tf)} disabled={pending} onChange={() => toggle(tf)} className="size-5 accent-[var(--t-accent)]" aria-label={`Trade ${label} signals`} />
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-muted" : "text-loss"}`}>
          {message.message}
        </p>
      )}
    </div>
  );
}
