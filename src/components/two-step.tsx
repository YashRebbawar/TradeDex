"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { startTotpAction, verifyTotpSetupAction, type TotpStart } from "@/app/(desk)/mfa-actions";
import type { TwoStep } from "@/lib/data/desk";

/** Two-step sign-in with an authenticator app (TOTP): set it up once; live trading needs a session signed in with it. */
export function TwoStepSignIn({ status }: { status: TwoStep }) {
  const [setup, setSetup] = useState<TotpStart | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  if (status.demo) return <p className="text-sm text-muted">Demo mode has no sign-in. With your own Supabase project, set up an authenticator app here.</p>;

  if (status.enrolledAt) {
    return (
      <div className="grid gap-1 text-sm">
        <p>
          <span className="text-gain">On</span> · authenticator app added {status.enrolledAt.slice(0, 10)}. Every sign-in asks for a code.
        </p>
        <p className={status.verifiedSession ? "text-muted" : "text-warn"}>
          {status.verifiedSession
            ? "This session was signed in with it, so the live switch will accept it."
            : "This session was not signed in with it. Sign out and in again before switching to live."}
        </p>
        <p className="text-xs text-muted">Lost the phone? Remove the factor in Supabase (Authentication, Users, your user), then set it up again here.</p>
      </div>
    );
  }

  if (!setup || !setup.ok) {
    return (
      <div className="grid gap-2 text-sm">
        <p>
          <span className="text-warn">Off.</span> Add an authenticator app (1Password, Google Authenticator, Authy…). Every sign-in will then
          ask for a 6-digit code, and live trading needs a session signed in with it.
        </p>
        <div>
          <button
            onClick={() => start(async () => setSetup(await startTotpAction()))}
            disabled={pending}
            className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-bg disabled:opacity-50"
          >
            {pending ? "Starting…" : "Set up an authenticator app"}
          </button>
        </div>
        {setup && !setup.ok && (
          <p role="alert" className="text-loss">
            {setup.message}
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      className="grid gap-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await verifyTotpSetupAction(setup.factorId, code);
          setMessage({ ok: r.ok, text: r.message });
          if (r.ok) router.refresh();
        });
      }}
    >
      <p>1. Scan this with your authenticator app, or type the setup key.</p>
      <div className="flex flex-wrap items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- a data URL from Supabase, nothing to optimise */}
        <img src={setup.qr} alt="QR code for your authenticator app" width={176} height={176} className="rounded-md bg-white p-2" />
        <code className="break-all rounded-md bg-panel-2 px-2 py-1 font-mono text-xs">{setup.secret}</code>
      </div>
      <label className="grid max-w-xs gap-1">
        <span>2. Enter the 6-digit code it shows</span>
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="rounded-md border border-line bg-panel-2 px-3 py-2 font-mono tracking-widest"
          required
        />
      </label>
      <div>
        <button type="submit" disabled={pending} className="rounded-md bg-accent px-3 py-1.5 font-semibold text-bg disabled:opacity-50">
          {pending ? "Checking…" : "Turn on two-step sign-in"}
        </button>
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-gain" : "text-loss"}>
          {message.text}
        </p>
      )}
    </form>
  );
}
