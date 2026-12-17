"use client";

import { useActionState } from "react";
import { saveNotesAction, type FormState } from "@/app/(desk)/actions";

const MOODS = ["calm", "confident", "anxious", "fomo", "tired", "angry"];

export function NotesForm({ id, notes, mood }: { id: string; notes: string; mood: string | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveNotesAction, { ok: true, message: "" });
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="grid gap-1 text-xs text-muted">
        Notes
        <textarea name="notes" defaultValue={notes} rows={3} maxLength={5000} className="text-sm" />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs text-muted">
          Mood
          <select name="mood" defaultValue={mood ?? ""} className="w-36 text-sm">
            <option value="">—</option>
            {MOODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <button
          disabled={pending}
          className="rounded-md bg-panel-2 px-3 py-2 text-sm font-medium hover:bg-line disabled:opacity-50"
        >
          {pending ? "Saving…" : "Save notes"}
        </button>
        <span role="status" className={`text-xs ${state.ok ? "text-muted" : "text-loss"}`}>
          {state.message}
        </span>
      </div>
    </form>
  );
}
