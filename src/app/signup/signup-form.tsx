"use client";

import { useActionState } from "react";
import { signUpAction, type SignupState } from "./actions";

export function SignupForm({ approval }: { approval: boolean }) {
  const [state, action, pending] = useActionState<SignupState, FormData>(signUpAction, { message: "", sent: false });
  if (state.sent) {
    return (
      <div role="status" className="grid gap-2 text-sm">
        <p className="font-medium">Request sent</p>
        <p className="text-muted">The desk&apos;s owner has to approve your account. After that, sign in with this email and password to connect your MT5.</p>
      </div>
    );
  }
  return (
    <form action={action} className="grid gap-3">
      <label className="grid gap-1 text-xs text-muted">
        Email
        <input name="email" type="email" autoComplete="username" maxLength={200} required autoFocus />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Password, at least 10 characters
        <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required />
      </label>
      <button disabled={pending} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
        {pending ? "Creating…" : "Create account"}
      </button>
      {approval && <p className="text-xs text-muted">The desk&apos;s owner approves each new account.</p>}
      <p role="alert" className="text-sm text-loss">{state.message}</p>
    </form>
  );
}
