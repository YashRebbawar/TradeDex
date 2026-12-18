"use client";

import { useActionState } from "react";
import { setGoldCapAction } from "@/app/(desk)/gold/actions";

type Result = { ok: boolean; message: string } | null;

export function GoldCapForm({ cap }: { cap: number }) {
  const [state, action, pending] = useActionState<Result, FormData>(setGoldCapAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-xs text-muted">
        Daily cap for the worker
        <input name="cap" type="number" min={0} max={800} step={10} defaultValue={cap} required className="num w-28 text-sm" />
      </label>
      <button disabled={pending} className="rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
        {pending ? "Saving…" : "Save cap"}
      </button>
      {state && <span role={state.ok ? "status" : "alert"} className={`text-xs ${state.ok ? "text-muted" : "text-loss"}`}>{state.message}</span>}
    </form>
  );
}
