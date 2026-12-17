"use client";

import { useActionState } from "react";
import { signIn, verifyTotp, type LoginState } from "./actions";

export function LoginForm({ startAtMfa }: { startAtMfa: boolean }) {
  const [pwState, pwAction, pwPending] = useActionState<LoginState, FormData>(signIn, { message: "", step: "password" });
  const [mfaState, mfaAction, mfaPending] = useActionState<LoginState, FormData>(verifyTotp, { message: "", step: "mfa" });
  const mfa = startAtMfa || pwState.step === "mfa";

  if (mfa) {
    return (
      <form action={mfaAction} className="grid gap-3">
        <label className="grid gap-1 text-xs text-muted">
          Code from your authenticator app
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus className="num text-lg tracking-widest" />
        </label>
        <button disabled={mfaPending} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
          {mfaPending ? "Checking…" : "Verify"}
        </button>
        <p role="status" className="text-sm text-loss">{mfaState.message}</p>
      </form>
    );
  }

  return (
    <form action={pwAction} className="grid gap-3">
      <label className="grid gap-1 text-xs text-muted">
        Email
        <input name="email" type="email" autoComplete="username" required autoFocus />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button disabled={pwPending} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
        {pwPending ? "Signing in…" : "Sign in"}
      </button>
      <p role="status" className="text-sm text-loss">{pwState.message}</p>
    </form>
  );
}
