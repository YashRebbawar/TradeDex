"use client";

import { useActionState, useState } from "react";
import { setGoldWindowsAction } from "@/app/(desk)/gold/actions";
import {
  GOLD_FRAME,
  GOLD_TIMEFRAMES,
  blockCover,
  type GoldBacktest,
  type GoldBacktestFrame,
  type GoldBacktestHours,
  type GoldFrameState,
  type GoldTimeframe,
  type GoldWindow,
  type GoldWindows,
} from "@/lib/gold-frames";

type Result = { ok: boolean; message: string } | null;

const DOT: Record<string, string> = { signal: "bg-gain", watching: "bg-warn", neutral: "bg-muted", "no-trade": "bg-loss", closed: "bg-muted" };
const FEW = 10; // fewer trades than this in a block: too few to judge

const fmtR = (r: number) => `${r > 0 ? "+" : ""}${r.toFixed(2)}`;

/** Each timeframe's switch and IST hours, its latest reading, and how it did by time of day in the backtest. */
export function GoldFramesForm({
  windows,
  frames,
  backtest,
  awake,
}: {
  windows: GoldWindows;
  frames: Partial<Record<GoldTimeframe, GoldFrameState>>;
  backtest: GoldBacktest | null;
  /** IST hours the worker runs today (04:00-20:30 New York, weekdays). */
  awake: GoldWindow;
}) {
  const [state, action, pending] = useActionState<Result, FormData>(setGoldWindowsAction, null);
  const [w, setW] = useState<GoldWindows>(windows);
  const set = (tf: GoldTimeframe, patch: Partial<GoldWindow>) => setW((old) => ({ ...old, [tf]: { ...old[tf], ...patch } }));
  return (
    <form action={action} className="grid gap-5">
      <ul className="grid gap-5">
        {GOLD_TIMEFRAMES.map((tf) => {
          const f = GOLD_FRAME[tf];
          const now = frames[tf];
          const bt = backtest?.frames[tf];
          return (
            <li key={tf} className="grid gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] lg:gap-6">
              <div className="grid content-start gap-2">
                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" name={`${tf}-on`} checked={w[tf].on} onChange={(e) => set(tf, { on: e.target.checked })} className="w-auto" />
                  {f.label} signals
                </label>
                <p className="text-xs text-muted">
                  {f.filter} trend filter, stop {f.risk} points, open for {f.life}.
                </p>
                <div className={`flex flex-wrap items-end gap-2 ${w[tf].on ? "" : "opacity-50"}`}>
                  <label className="grid gap-1 text-xs text-muted">
                    From (IST)
                    <input type="time" lang="en-GB" name={`${tf}-from`} value={w[tf].from} step={900} required onChange={(e) => set(tf, { from: e.target.value })} className="num w-28 text-sm" />
                  </label>
                  <label className="grid gap-1 text-xs text-muted">
                    To (IST)
                    <input type="time" lang="en-GB" name={`${tf}-to`} value={w[tf].to} step={900} required onChange={(e) => set(tf, { to: e.target.value })} className="num w-28 text-sm" />
                  </label>
                  <span className="pb-2 text-xs text-muted">{w[tf].on && w[tf].from === w[tf].to ? "Same times: all day" : ""}</span>
                </div>
                {now ? (
                  <p className="flex items-start gap-2 text-xs">
                    <span className={`mt-1 size-2 shrink-0 rounded-full ${DOT[now.state] ?? "bg-muted"}`} aria-hidden />
                    <span className="min-w-0">
                      <span className="text-muted">Latest reading: </span>
                      {now.reason}
                    </span>
                  </p>
                ) : (
                  <p className="text-xs text-muted">Not read yet: the worker reads it at the next {f.label} close.</p>
                )}
              </div>
              <Hours tf={tf} bt={bt ?? null} cost={backtest?.cost ?? 1} w={w[tf]} awake={awake} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <p className="order-last w-full flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
          <span><span className="mr-1 inline-block h-2 w-3 rounded-sm bg-gain/45 align-middle" aria-hidden />made money</span>
          <span><span className="mr-1 inline-block h-2 w-3 rounded-sm bg-loss/45 align-middle" aria-hidden />lost money</span>
          <span><span className="mr-1 inline-block h-0.5 w-3 bg-accent align-middle" aria-hidden />your hours</span>
          <span>faded: worker asleep, or under {FEW} signals</span>
        </p>
        <button disabled={pending} className="rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
          {pending ? "Saving…" : "Save hours"}
        </button>
        {state && <span role={state.ok ? "status" : "alert"} className={`text-xs ${state.ok ? "text-muted" : "text-loss"}`}>{state.message}</span>}
      </div>
    </form>
  );
}

function Hours({ tf, bt, cost, w, awake }: { tf: GoldTimeframe; bt: GoldBacktestFrame | null; cost: number; w: GoldWindow; awake: GoldWindow }) {
  if (!bt) return <p className="self-center text-xs text-muted">No backtest for the {GOLD_FRAME[tf].label} timeframe yet.</p>;
  const big = Math.max(0.3, ...bt.hours.map((h) => Math.abs(h.r ?? 0)));
  return (
    <div className="grid min-w-0 content-start gap-2">
      <p className="text-xs text-muted">
        Backtest, {day(bt.from)} to {day(bt.to)}: <span className="num text-ink">{bt.n}</span> signals,{" "}
        {bt.r === null ? "none settled" : (
          <>
            <span className="num text-ink">{fmtR(bt.r)}R</span> a trade after {cost} point of costs ({bt.r0 === null ? "–" : `${fmtR(bt.r0)}R`} before)
          </>
        )}
        . By IST time of the signal:
      </p>
      <ol className="grid grid-cols-4 gap-1 sm:grid-cols-8" aria-label={`${GOLD_FRAME[tf].label} backtest by IST time of day`}>
        {bt.hours.map((h) => (
          <Cell key={h.from} h={h} big={big} chosen={blockCover(w, h.from, h.to)} asleep={blockCover(awake, h.from, h.to) === 0} />
        ))}
      </ol>
    </div>
  );
}

function Cell({ h, big, chosen, asleep }: { h: GoldBacktestHours; big: number; chosen: number; asleep: boolean }) {
  const few = h.n < FEW || h.r === null;
  const tint = h.r === null ? 0 : Math.min(1, Math.abs(h.r) / big);
  const label = `${h.from}-${h.to} IST: ${h.n} signals${h.r === null ? "" : `, ${fmtR(h.r)}R a trade, ${Math.round((h.ahead ?? 0) * 100)}% ahead`}${asleep ? ", worker asleep" : ""}${chosen ? ", inside your hours" : ""}`;
  return (
    <li title={label} aria-label={label} className={`relative overflow-hidden rounded-md border border-line px-1.5 pb-2 pt-1 ${few || asleep ? "opacity-45" : ""}`}>
      {h.r !== null && (
        <span aria-hidden className={`absolute inset-0 ${h.r >= 0 ? "bg-gain" : "bg-loss"}`} style={{ opacity: 0.08 + 0.37 * tint }} />
      )}
      <span className="relative block text-[11px] text-muted">{h.from.slice(0, 2)}-{h.to.slice(0, 2)}</span>
      <span className="num relative block text-sm font-medium">{h.r === null ? "–" : fmtR(h.r)}</span>
      <span className="num relative block text-[11px] text-muted">{h.n}</span>
      {chosen > 0 && <span aria-hidden className="absolute bottom-0 left-0 h-1 bg-accent" style={{ width: `${chosen * 100}%` }} />}
    </li>
  );
}

const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(new Date(iso));
