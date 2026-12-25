"use client";

import { useActionState } from "react";
import { saveMt5Action } from "@/app/(desk)/connect/actions";

export function Mt5ConnectForm({ login, server }: { login: string; server: string }) {
  const [state, action, pending] = useActionState(saveMt5Action, null);
  return (
    <form action={action} className="grid gap-4">
      <label className="grid gap-1 text-xs text-muted">
        Account number
        <input name="login" inputMode="numeric" autoComplete="off" required defaultValue={login} className="num text-sm" />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Trading password
        <input name="password" type="password" autoComplete="off" required className="text-sm" />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Server
        <input name="server" autoComplete="off" spellCheck={false} required defaultValue={server} placeholder="Exness-MT5Trial8" className="text-sm" />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input name="demo" type="checkbox" required className="mt-1" />
        This is a demo account, with a password I use nowhere else.
      </label>
      <button disabled={pending} className="justify-self-start rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
        {pending ? "Saving…" : "Save and connect"}
      </button>
      {state && <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-muted" : "text-loss"}`}>{state.message}</p>}
    </form>
  );
}
