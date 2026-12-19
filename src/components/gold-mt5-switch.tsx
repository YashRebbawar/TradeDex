"use client";

import { useState, useTransition } from "react";
import { closeAllMt5Action, setMt5OnAction } from "@/app/(desk)/gold-account/actions";

/** The on/off switch for automatic demo trading, and the button that closes the desk's open trades. */
export function Mt5Switch({ on, ready, hasOpen, closing }: { on: boolean; ready: boolean; hasOpen: boolean; closing: boolean }) {
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      setMessage(await fn());
      setConfirm(false);
    });
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {on ? (
          <button onClick={() => run(() => setMt5OnAction(false))} disabled={pending} className="rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
            {pending ? "Saving…" : "Turn off automatic trading"}
          </button>
        ) : confirm ? (
          <>
            <button onClick={() => run(() => setMt5OnAction(true))} disabled={pending} className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-bg disabled:opacity-50">
              {pending ? "Turning on…" : "Yes, trade the signals on the demo account"}
            </button>
            <button onClick={() => setConfirm(false)} disabled={pending} className="rounded-md px-3 py-2 text-sm text-muted hover:bg-panel-2">
              Cancel
            </button>
          </>
        ) : (
          <button onClick={() => setConfirm(true)} disabled={!ready || closing} className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-bg disabled:opacity-40">
            Turn on automatic trading
          </button>
        )}
        {hasOpen && (
          <button onClick={() => run(closeAllMt5Action)} disabled={pending || closing} className="rounded-md border border-loss/40 px-3 py-2 text-sm text-loss hover:bg-loss/10 disabled:opacity-50">
            {closing ? "Closing…" : "Close open trades now"}
          </button>
        )}
      </div>
      {confirm && !on && (
        <p className="text-xs text-muted">
          Every new 5-minute signal is then placed without asking you, at 0.01 lot with its stop and target. Demo account only: the desk refuses any other.
        </p>
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-muted" : "text-loss"}`}>
          {message.message}
        </p>
      )}
    </div>
  );
}
