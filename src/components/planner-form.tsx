"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { useNow } from "./clock";
import Link from "next/link";
import type { Settings } from "@/lib/types";
import type { DayState } from "@/lib/desk/risk";
import { describe } from "@/lib/desk/risk";
import type { EntryType, PlanInput, StopRule, TargetRule } from "@/lib/desk/plan-math";
import { buildEntry } from "@/lib/desk/build";
import { openingRangeAction, sendPlanAction } from "@/app/(desk)/desk-actions";
import type { Outcome } from "@/lib/desk/tickets";
import { price, usd } from "@/lib/format";
import { ReplayPanel } from "./replay-panel";

const SETUPS = ["opening-range breakout", "level", "20-day breakout", "bull flag", "reclaimed 20-day average", "oversold bounce"];

const n = (v: string) => (v.trim() === "" ? null : Number(v));

function Step({ n: num, title, children, done }: { n: number; title: string; children: React.ReactNode; done?: boolean }) {
  return (
    <section className="relative grid grid-cols-[2rem_1fr] gap-x-3 md:grid-cols-[2.5rem_1fr] md:gap-x-4">
      {/* The rail joining the steps, from this marker down to the next */}
      {num < 6 && <span className="absolute bottom-[-1rem] left-4 top-10 w-px bg-line md:left-5" aria-hidden />}
      <span
        className={`num relative z-[1] mt-4 grid size-8 place-items-center rounded-full font-display text-sm font-semibold ring-4 ring-bg md:size-10 ${
          done ? "bg-gain text-bg" : "bg-panel-2 text-muted ring-offset-0"
        }`}
        aria-label={done ? `Step ${num}, done` : `Step ${num}`}
      >
        {done ? "✓" : num}
      </span>
      <div className="glass spotlight rounded-2xl p-5">
        <h2 className="section-label mb-4">{title}</h2>
        {children}
      </div>
    </section>
  );
}

function Num({ label, name, value, onChange, step = "0.01", hint }: { label: string; name: string; value: string; onChange: (v: string) => void; step?: string; hint?: string }) {
  return (
    <label className="grid content-start gap-1 text-xs text-muted">
      {label}
      <input name={name} type="number" inputMode="decimal" step={step} min="0" value={value} onChange={(e) => onChange(e.target.value)} className="num text-sm" />
      {hint && <span>{hint}</span>}
    </label>
  );
}

export type PlannerPrefill = {
  setup?: string;
  orHigh?: string;
  orLow?: string;
  entry?: string;
  entryType?: EntryType;
  stop?: string;
  target?: string;
  flatBy?: string;
  /** An imported skill plan this ticket replaces: it is retired once the desk's own plan is saved. */
  fromPlan?: string;
};
export type SymbolContext = { earnings: string | null; news: { title: string; url: string; tags: string[]; publishedAt: string; important: boolean }[] };

export function PlannerForm({
  initialSymbol,
  settings,
  day,
  brokerKind,
  prefill = {},
  context = {},
  today,
}: {
  initialSymbol: string;
  settings: Settings;
  day: DayState;
  brokerKind: "alpaca-paper" | "alpaca-live" | "simulated" | null;
  prefill?: PlannerPrefill;
  /** Earnings dates and recent news per symbol, from the Watchlist. */
  context?: Record<string, SymbolContext>;
  today: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [symbol, setSymbol] = useState(initialSymbol);
  const [setup, setSetup] = useState(prefill.setup && SETUPS.includes(prefill.setup) ? prefill.setup : SETUPS[0]);
  const [orMinutes, setOrMinutes] = useState("15");
  const [orHigh, setOrHigh] = useState(prefill.orHigh ?? "");
  const [orLow, setOrLow] = useState(prefill.orLow ?? "");
  const [entry, setEntry] = useState(prefill.entry ?? "");
  const [entryType, setEntryType] = useState<EntryType>(prefill.entryType ?? "stop_limit");
  const [stopRule, setStopRule] = useState<StopRule>(prefill.stop ? "price" : "range-midpoint");
  const [stopPrice, setStopPrice] = useState(prefill.stop ?? "");
  const [stopPercent, setStopPercent] = useState("1");
  const [atr, setAtr] = useState("");
  const [atrMultiple, setAtrMultiple] = useState("1");
  const [targetRule, setTargetRule] = useState<TargetRule>(prefill.target ? "price" : "2R");
  const [targetPrice, setTargetPrice] = useState(prefill.target ?? "");
  const [flatBy, setFlatBy] = useState(prefill.flatBy && prefill.flatBy < settings.flatBy ? prefill.flatBy : settings.flatBy);
  const [alerts, setAlerts] = useState(true);
  const [rangeMsg, setRangeMsg] = useState("");
  const [loading, startLoading] = useTransition();
  const [state, send, sending] = useActionState<Outcome | null, FormData>(sendPlanAction, null);

  // The risk check depends on the clock (entry window, flat-by): re-run it as time passes.
  const now = useNow(15_000);

  const isOrb = setup === "opening-range breakout";
  const input: PlanInput = {
    symbol: symbol.trim().toUpperCase(),
    setup,
    orHigh: n(orHigh),
    orLow: n(orLow),
    entry: n(entry) ?? 0,
    entryType,
    stopRule,
    stopPrice: n(stopPrice),
    stopPercent: n(stopPercent),
    atr: n(atr),
    atrMultiple: n(atrMultiple),
    targetRule,
    targetPrice: n(targetPrice),
    flatBy,
    orMinutes: Number(orMinutes),
  };
  const built = now ? buildEntry(input, settings, day, now) : null;
  const ctx = context[input.symbol];

  function loadRange() {
    setRangeMsg("");
    startLoading(async () => {
      const r = await openingRangeAction(symbol, Number(orMinutes));
      if (!r.ok) return setRangeMsg(r.message);
      setOrHigh(r.high.toFixed(2));
      setOrLow(r.low.toFixed(2));
      if (!entry) setEntry((r.high + 0.01).toFixed(2));
      setRangeMsg(`${r.bars} one-minute bars${r.simulated ? " · simulated in demo mode" : ""}`);
    });
  }

  if (state?.ok) {
    return (
      <div className="rounded-xl border border-gain/30 bg-gain/10 p-4 text-sm">
        <p className="font-semibold text-gain">{state.message}</p>
        <p className="mt-1 text-muted">Nothing is sent to the broker until you tap Approve on the ticket.</p>
        <Link href="/orders" className="mt-3 inline-block rounded-md bg-accent px-3 py-1.5 font-semibold text-bg">
          Open the Order desk
        </Link>
      </div>
    );
  }

  const v = built?.verdict;
  return (
    <form ref={formRef} action={send} className="grid gap-4">
      {prefill.fromPlan && <input type="hidden" name="fromPlan" value={prefill.fromPlan} />}
      <Step n={1} title="Setup and entry" done={!!built?.ticket}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="grid gap-1 text-xs text-muted">
            Symbol
            <input name="symbol" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} required autoCapitalize="characters" className="text-sm uppercase" />
          </label>
          <label className="col-span-1 grid gap-1 text-xs text-muted sm:col-span-2">
            Setup
            <select name="setup" value={setup} onChange={(e) => setSetup(e.target.value)} className="text-sm">
              {SETUPS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted">
            Order
            <select name="entryType" value={entryType} onChange={(e) => setEntryType(e.target.value as EntryType)} className="text-sm">
              <option value="stop_limit">Buy on the break (stop-limit)</option>
              <option value="limit">Buy at a limit</option>
            </select>
          </label>
        </div>
        {isOrb && (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="grid gap-1 text-xs text-muted">
              Range minutes
              <select name="orMinutes" value={orMinutes} onChange={(e) => setOrMinutes(e.target.value)} className="text-sm">
                {["5", "15", "30"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <Num label="Range high" name="orHigh" value={orHigh} onChange={setOrHigh} />
            <Num label="Range low" name="orLow" value={orLow} onChange={setOrLow} />
            <div className="flex items-end">
              <button type="button" onClick={loadRange} disabled={!symbol || loading || !brokerKind} className="w-full rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
                {loading ? "Loading…" : "Load range"}
              </button>
            </div>
          </div>
        )}
        {!isOrb && (
          <>
            <input type="hidden" name="orHigh" value="" />
            <input type="hidden" name="orLow" value="" />
            <input type="hidden" name="orMinutes" value={orMinutes} />
          </>
        )}
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Num label={entryType === "stop_limit" ? "Entry trigger" : "Entry limit"} name="entry" value={entry} onChange={setEntry} hint={isOrb ? "One cent over the range high" : undefined} />
        </div>
        {rangeMsg && <p className="mt-2 text-xs text-muted">{rangeMsg}</p>}
        {ctx?.earnings && ctx.earnings >= today && (
          <p role="note" className={`mt-3 rounded-md border px-3 py-2 text-sm ${ctx.earnings === today ? "border-loss/40 bg-loss/10 text-loss" : "border-line text-muted"}`}>
            {ctx.earnings === today
              ? `${input.symbol} reports earnings today (${ctx.earnings}): the price can jump past any stop. The date is from the Watchlist or FMP's earnings calendar, which does not say before the open or after the close.`
              : `Next earnings ${ctx.earnings}, after today's flat-by.`}
          </p>
        )}
        {ctx && ctx.news.length > 0 && (
          <div className="mt-3 text-sm">
            <p className="text-xs text-muted">Latest news for {input.symbol} (leads, not facts; open the story before you rely on it)</p>
            <ul className="mt-1 grid gap-1">
              {ctx.news.slice(0, 3).map((n) => (
                <li key={n.url}>
                  {n.important && <span className="mr-1 text-warn">!</span>}
                  <a href={n.url} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-2 hover:decoration-ink">
                    {n.title}
                  </a>
                  {n.tags.length > 0 && <span className="text-xs text-muted"> · {n.tags.join(", ")}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {entryType === "stop_limit" && Number(entry) > 0 && built && built.fill > 0 && (
          <p className="mt-2 text-xs text-muted">Fills no higher than {price(built.fill)}; sizing and R use that worst case.</p>
        )}
      </Step>

      <Step n={2} title="Exit plan" done={built?.stop != null && built?.target != null}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="grid gap-1 text-xs text-muted">
            Stop rule
            <select name="stopRule" value={stopRule} onChange={(e) => setStopRule(e.target.value as StopRule)} className="text-sm">
              <option value="range-midpoint">Range midpoint</option>
              <option value="range-low">Range low</option>
              <option value="price">Price</option>
              <option value="percent">% below entry</option>
              <option value="atr">ATR multiple</option>
            </select>
          </label>
          {stopRule === "price" ? <Num label="Stop price" name="stopPrice" value={stopPrice} onChange={setStopPrice} /> : <input type="hidden" name="stopPrice" value={stopPrice} />}
          {stopRule === "percent" ? <Num label="% below" name="stopPercent" value={stopPercent} onChange={setStopPercent} step="0.1" /> : <input type="hidden" name="stopPercent" value={stopPercent} />}
          {stopRule === "atr" ? (
            <>
              <Num label="ATR" name="atr" value={atr} onChange={setAtr} />
              <Num label="× ATR" name="atrMultiple" value={atrMultiple} onChange={setAtrMultiple} step="0.1" />
            </>
          ) : (
            <>
              <input type="hidden" name="atr" value={atr} />
              <input type="hidden" name="atrMultiple" value={atrMultiple} />
            </>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="grid gap-1 text-xs text-muted">
            Target
            <select name="targetRule" value={targetRule} onChange={(e) => setTargetRule(e.target.value as TargetRule)} className="text-sm">
              <option value="1R">1R</option>
              <option value="2R">2R</option>
              <option value="3R">3R</option>
              <option value="price">Price</option>
            </select>
          </label>
          {targetRule === "price" ? <Num label="Target price" name="targetPrice" value={targetPrice} onChange={setTargetPrice} /> : <input type="hidden" name="targetPrice" value={targetPrice} />}
          <label className="grid gap-1 text-xs text-muted">
            Flat by (ET)
            <input name="flatBy" type="time" value={flatBy} onChange={(e) => setFlatBy(e.target.value)} className="num text-sm" />
          </label>
        </div>
        <dl className="num mt-3 grid grid-cols-3 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted">Stop</dt>
            <dd>{price(built?.stop)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Target</dt>
            <dd>{price(built?.target)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Reward:risk</dt>
            <dd>{built?.rr?.toFixed(2) ?? "—"}</dd>
          </div>
        </dl>
      </Step>

      <Step n={3} title="Replay" done={false}>
        <ReplayPanel
          form={() => formRef.current}
          signature={JSON.stringify(input)}
          ready={!!brokerKind && built?.stop != null && built?.target != null && input.entry > 0 && !!input.symbol}
        />
      </Step>

      <Step n={4} title="Size" done={(built?.sized.shares ?? 0) > 0}>
        {built && built.sized.byLimit.length > 0 ? (
          <>
            <p className="num text-lg font-semibold">
              {built.sized.shares} shares <span className="text-sm font-normal text-muted">· decided by {built.sized.decidedBy}</span>
            </p>
            <ul className="num mt-2 grid gap-1 text-sm">
              {built.sized.byLimit.map((l) => (
                <li key={l.limit} className={`flex justify-between ${l.limit === built.sized.decidedBy ? "text-ink" : "text-muted"}`}>
                  <span>{l.limit}</span>
                  <span>{l.shares} shares</span>
                </li>
              ))}
            </ul>
            <p className="num mt-2 text-sm">
              Max loss at the stop <span className="font-semibold">{usd(built.sized.maxLoss)}</span> · cost {usd(built.sized.cost)}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">{built?.problem ?? "Fill in the entry and exit plan."}</p>
        )}
      </Step>

      <Step n={5} title="Risk check" done={v?.verdict === "PASS"}>
        {v ? (
          <>
            <p className={`mb-2 text-lg font-bold ${v.verdict === "PASS" ? "text-gain" : "text-loss"}`}>{v.verdict}</p>
            <ul className="grid gap-1 text-sm">
              {v.checks.map((c) => (
                <li key={c.rule} className="flex gap-2">
                  <span aria-hidden className={c.ok ? "text-gain" : "text-loss"}>{c.ok ? "✓" : "✕"}</span>
                  <span className={c.ok ? "text-muted" : ""}>
                    <span className="font-medium text-ink">{c.rule}</span> · {c.detail}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-sm text-muted">{built?.problem ?? "Waiting for the plan."}</p>
        )}
      </Step>

      <Step n={6} title="Send to the Order desk">
        {built?.ticket && <p className="mb-3 text-sm">{describe(built.ticket)}</p>}
        <label className="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" name="alerts" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} className="w-auto" />
          Add stop, target and flat-by alerts
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={sending || !built?.ticket || built.ticket.qty < 1} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
            {sending ? "Sending…" : "Send to the Order desk"}
          </button>
          {state && !state.ok && <span role="alert" className="text-sm text-loss">{state.message}</span>}
        </div>
        <p className="mt-2 text-xs text-muted">
          {v?.verdict === "BLOCK"
            ? "You can send a blocked ticket to prepare it; Approve runs the check again and stays refused until it passes."
            : "The ticket waits for your Approve. The check runs again at that moment."}{" "}
          Not financial advice.
        </p>
      </Step>
    </form>
  );
}
