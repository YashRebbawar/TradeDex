"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { backToPaperAction, goLiveAction, testConnectionAction, type ActionResult } from "@/app/(desk)/review-actions";
import { GATE_DAYS, GATE_REVIEWED, LIVE_PHRASE, type LiveGate } from "@/lib/weekly";
import { rMultiple } from "@/lib/format";

function Line({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden className={ok ? "text-gain" : "text-loss"}>
        {ok ? "✓" : "✕"}
      </span>
      <span>
        <span className="sr-only">{ok ? "Met: " : "Not met: "}</span>
        {children}
      </span>
    </li>
  );
}

/** Paper or live: the gate, the typed confirmation, and the way back. */
export function LiveSwitch({ paper, gate, liveKeys, demo }: { paper: boolean; gate: LiveGate; liveKeys: boolean; demo: boolean }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(goLiveAction, { ok: true, message: "" });
  const [back, setBack] = useState<ActionResult | null>(null);
  const [going, start] = useTransition();
  const router = useRouter();
  const ready = gate.passed && liveKeys && !demo;

  if (!paper) {
    return (
      <div className="grid gap-3">
        <p className="rounded-md border border-loss/50 bg-loss/10 px-3 py-2 text-sm font-semibold text-loss">
          LIVE · new tickets go to your live Alpaca account and use real money. Each one still needs its own Approve.
        </p>
        <div>
          <button
            onClick={() =>
              start(async () => {
                setBack(await backToPaperAction());
                router.refresh();
              })
            }
            disabled={going}
            className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-panel-2 disabled:opacity-50"
          >
            {going ? "Switching…" : "Back to paper"}
          </button>
          <p className="mt-2 text-xs text-muted">Always allowed. Open live positions keep their exits on the live account.</p>
          {back && (
            <p role="status" className={`mt-1 text-sm ${back.ok ? "text-gain" : "text-loss"}`}>
              {back.message}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3 text-sm">
      <p>
        <span className="font-semibold">Paper</span> · live unlocks only when all of these hold:
      </p>
      <ul className="grid gap-1">
        <Line ok={gate.reviewed >= GATE_REVIEWED}>
          {GATE_REVIEWED} closed paper trades reviewed in the Journal: <span className="num">{gate.reviewed}</span> so far
        </Line>
        <Line ok={gate.avgR !== null && gate.avgR > 0}>
          Average above 0R over all <span className="num">{gate.closed}</span> closed paper trades with a stop:{" "}
          <span className="num">{rMultiple(gate.avgR)}</span>
        </Line>
        <Line ok={gate.monthOk}>
          At least {GATE_DAYS} days of paper results: {gate.firstExit ? <>first closed {gate.firstExit.slice(0, 10)}</> : "none yet"}
        </Line>
        <Line ok={liveKeys && !demo}>
          Live keys on the server (ALPACA_LIVE_KEY_ID, ALPACA_LIVE_SECRET_KEY){demo ? ": never in demo mode" : ""}
        </Line>
      </ul>
      {ready ? (
        <form action={action} className="grid gap-2 rounded-md border border-loss/40 p-3">
          <label className="grid gap-1">
            <span>
              Type <span className="num font-semibold">{LIVE_PHRASE}</span> to trade real money. You need to be signed in with your second
              factor.
            </span>
            <input name="phrase" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="num max-w-xs text-sm" />
          </label>
          <div>
            <button disabled={pending} className="rounded-md bg-loss px-3 py-1.5 text-sm font-semibold text-bg disabled:opacity-50">
              {pending ? "Checking…" : "Switch to live"}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <button disabled className="rounded-md border border-line px-3 py-1.5 text-sm text-muted disabled:cursor-not-allowed">
            Switch to live · locked
          </button>
        </div>
      )}
      {state.message && (
        <p role="status" className={state.ok ? "text-gain" : "text-loss"}>
          {state.message}
        </p>
      )}
      <p className="text-xs text-muted">
        The database checks the same gate and the second factor again, so live cannot be turned on by mistake or from another client.
        Average R counts every closed paper trade with a stop, reviewed or not.
      </p>
    </div>
  );
}

/** Reads buying power from one account to show the keys work. */
export function ConnectionTest({ account }: { account: "paper" | "live" }) {
  const [out, setOut] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        onClick={() => start(async () => setOut(await testConnectionAction(account)))}
        disabled={pending}
        className="rounded-md border border-line px-2 py-1 text-xs hover:bg-panel-2 disabled:opacity-50"
      >
        {pending ? "Testing…" : "Test"}
      </button>
      {out && (
        <span role="status" className={`text-xs ${out.ok ? "text-gain" : "text-loss"}`}>
          {out.message}
        </span>
      )}
    </span>
  );
}
