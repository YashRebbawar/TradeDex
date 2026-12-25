"use client";

import { useActionState } from "react";
import { joinAction, type JoinState } from "./actions";

export function JoinForm() {
  const [state, action, pending] = useActionState<JoinState, FormData>(
    (prev, form) => {
      // The link's secret is after the #, so it never reaches a server log; it is sent only with the new password.
      form.set("token", window.location.hash.slice(1));
      form.set("type", new URLSearchParams(window.location.search).get("type") ?? "");
      return joinAction(prev, form);
    },
    { message: "", verified: false },
  );
  return (
    <form action={action} className="grid gap-3">
      <label className="grid gap-1 text-xs text-muted">
        New password, at least 10 characters
        <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required autoFocus />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        The same password again
        <input name="again" type="password" autoComplete="new-password" minLength={10} maxLength={72} required />
      </label>
      <button disabled={pending} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
        {pending ? "Saving…" : "Save and sign in"}
      </button>
      <p role="status" className="text-sm text-loss">{state.message}</p>
    </form>
  );
}
