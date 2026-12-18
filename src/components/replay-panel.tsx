"use client";

import { useState, useTransition } from "react";
import { replayAction } from "@/app/(desk)/desk-actions";
import type { Replay, ReplayError } from "@/lib/desk/replay";
import { price, rMultiple } from "@/lib/format";

const pc = (x: number) => `${(100 * x).toFixed(1)}%`;

/** The replay odds as the Planner and the Order desk show them. */
export function ReplayView({ r }: { r: Replay }) {
  const rows = [
    { label: "Target first", value: r.pTarget, cls: "bg-gain" },
    { label: "Stop first", value: r.pStop, cls: "bg-loss" },
    { label: `Neither, still open at ${r.until}`, value: r.pNeither, cls: "bg-muted" },
  ];
  const h = r.history;
  return (
    <div className="grid gap-3 text-sm">
      <p className="text-xs font-semibold tracking-wide text-warn uppercase">
        Simulation, not a prediction{r.demoData ? " · demo data, made up" : ""}
      </p>
      <div>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-panel-2" role="img" aria-label={rows.map((x) => `${x.label} ${pc(x.value)}`).join(", ")}>
          {rows.map((x, i) => (
            <span key={x.label} className={`${x.cls} ${i ? "border-l-2 border-panel" : ""}`} style={{ width: `${100 * x.value}%` }} />
          ))}
        </div>
        <dl className="num mt-2 grid gap-1">
          {rows.map((x) => (
            <div key={x.label} className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-muted">
                <span aria-hidden className={`inline-block h-2 w-2 rounded-sm ${x.cls}`} />
                {x.label}
              </dt>
              <dd>{pc(x.value)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Green (target first, or above the entry at {r.until})</dt>
            <dd>{pc(r.pGreen)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Price at {r.until}: median, 90% between</dt>
            <dd>
              {price(r.medianClose)} · {price(r.p5Close)}–{price(r.p95Close)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Average R</dt>
            <dd>{rMultiple(r.avgR)}</dd>
          </div>
        </dl>
      </div>
      <p className="text-xs text-muted">
        {r.replays.toLocaleString("en-US")} replays from {r.from} to {r.until} ({r.barsLeft} five-minute bars), seed {r.seed}, from {r.poolSessions} sessions{" "}
        {r.poolFrom} to {r.poolTo}.
      </p>
      <p>
        <span className="font-medium">History: </span>
        {h.rule ? (
          <>
            the same rule ({h.rule}) on {h.sessions} real sessions
            {h.eligible !== null ? <>, {h.eligible} of them after a matching close,</> : null}{" "}
            {h.triggered ? (
              <>
                fired {h.triggered} {h.triggered === 1 ? "time" : "times"}: {h.target} target, {h.stop} stop, {h.close} neither. Average R{" "}
                {rMultiple(h.avgR)}.
              </>
            ) : (
              <>never fired.</>
            )}
            {h.note ? <span className="text-muted"> {h.note}</span> : null}
          </>
        ) : (
          <span className="text-muted">{h.note}</span>
        )}
      </p>
      <p className="font-semibold">{r.verdict}</p>
      {r.notes.map((n) => (
        <p key={n} className="text-muted">
          {n}
        </p>
      ))}
      <p className="text-xs text-muted">{r.note}</p>
    </div>
  );
}

export function ReplayPanel({ form, signature, ready }: { form: () => HTMLFormElement | null; signature: string; ready: boolean }) {
  const [result, setResult] = useState<{ sig: string; r: Replay | ReplayError } | null>(null);
  const [running, start] = useTransition();

  function run() {
    const el = form();
    if (!el) return;
    const data = new FormData(el);
    start(async () => setResult({ sig: signature, r: await replayAction(data) }));
  }

  const stale = result && result.sig !== signature;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={run} disabled={!ready || running} className="rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
          {running ? "Replaying 10,000 sessions…" : result ? "Run again" : "Run replay"}
        </button>
        <span className="text-xs text-muted">
          {stale ? "The plan changed since this replay: run it again." : "Also saved with the plan when you send it."}
        </span>
      </div>
      {result && !result.r.ok && <p className="text-sm text-warn">{result.r.message}</p>}
      {result?.r.ok && <div className={stale ? "opacity-50" : ""}><ReplayView r={result.r} /></div>}
    </div>
  );
}
