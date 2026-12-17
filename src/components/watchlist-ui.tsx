"use client";

import { useActionState, useState, useTransition } from "react";
import { addWatchFormAction, markSeenAction, removeWatchAction, updateWatchAction } from "@/app/(desk)/scan-actions";

type Result = { ok: boolean; message: string } | null;

export function AddWatchForm() {
  const [state, action, pending] = useActionState<Result, FormData>(addWatchFormAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-xs text-muted">
        Ticker
        <input name="symbol" required autoCapitalize="characters" placeholder="SPY" className="w-32 text-sm uppercase" />
      </label>
      <button disabled={pending} className="rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
        {pending ? "Adding…" : "Add"}
      </button>
      {state && <span role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-muted" : "text-loss"}`}>{state.message}</span>}
    </form>
  );
}

export function WatchEdit({ id, nextEarnings, note }: { id: string; nextEarnings: string | null; note: string }) {
  const [state, action, pending] = useActionState<Result, FormData>(updateWatchAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="grid gap-1 text-xs text-muted">
        Next earnings
        <input type="date" name="nextEarnings" defaultValue={nextEarnings ?? ""} className="num text-sm" />
      </label>
      <label className="grid min-w-40 flex-1 gap-1 text-xs text-muted">
        Note
        <input name="note" defaultValue={note} maxLength={500} className="text-sm" />
      </label>
      <button disabled={pending} className="rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
        {pending ? "Saving…" : "Save"}
      </button>
      {state && <span role={state.ok ? "status" : "alert"} className={`text-xs ${state.ok ? "text-muted" : "text-loss"}`}>{state.message}</span>}
    </form>
  );
}

export function RemoveWatch({ id, symbol }: { id: string; symbol: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-label={`Remove ${symbol} from the watchlist`}
        onClick={() => start(async () => setMsg((await removeWatchAction(id)).ok ? "" : "Could not remove."))}
        className="rounded-md px-2 py-1 text-xs text-muted hover:text-loss disabled:opacity-50"
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {msg && <span className="text-xs text-loss">{msg}</span>}
    </>
  );
}

export function MarkSeen({ ids }: { ids: string[] }) {
  const [pending, start] = useTransition();
  if (!ids.length) return null;
  return (
    <button type="button" disabled={pending} onClick={() => start(async () => void (await markSeenAction(ids)))} className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline disabled:opacity-50">
      {pending ? "Marking…" : `Mark ${ids.length} as read`}
    </button>
  );
}
