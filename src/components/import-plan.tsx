"use client";

import { useActionState, useState } from "react";
import { importSkillPlanAction, type ImportState } from "@/app/(desk)/plan/import-actions";

/** Brings in trader/plan.json from the trader-exit skill: paste it or pick the file. */
export function ImportPlan() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, send, sending] = useActionState<ImportState, FormData>(importSkillPlanAction, null);

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-sm text-accent underline-offset-2 hover:underline">
        Import a plan from your trader skills
      </button>
    );

  return (
    <section className="rounded-xl border border-line bg-panel p-4">
      <h2 className="mb-1 text-sm font-semibold">Import a plan from your trader skills</h2>
      <p className="mb-3 text-xs text-muted">
        The trader-exit skill writes <code>trader/plan.json</code> on your computer. Saving it here lets a trade you place with the skills show
        its setup, stop and target in the Journal. Nothing is sent to the broker; the Planner opens filled in if you want the desk to send it.
      </p>
      <form action={send} className="grid gap-2">
        <input
          type="file"
          accept="application/json,.json"
          aria-label="plan.json file"
          className="text-xs text-muted"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setText(f.size > 20_000 ? "" : await f.text());
          }}
        />
        <textarea
          name="plan"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          placeholder='{"created_by": "trader-exit", "symbol": "NVDA", ...}'
          aria-label="plan.json contents"
          className="num w-full text-xs"
        />
        <div className="flex items-center gap-3">
          <button type="submit" disabled={sending || !text.trim()} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-bg disabled:opacity-50">
            {sending ? "Saving…" : "Save plan"}
          </button>
          <button type="button" onClick={() => setOpen(false)} className="text-sm text-muted">
            Cancel
          </button>
          {state && !state.ok && <p role="alert" className="text-sm text-loss">{state.message}</p>}
        </div>
      </form>
    </section>
  );
}
