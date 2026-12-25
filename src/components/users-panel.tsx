"use client";

import { useActionState, useState, useTransition } from "react";
import { addUserAction, answerSignupAction, removeUserAction, setSignupsAction, type UserResult } from "@/app/(desk)/settings/user-actions";
import type { Member } from "@/lib/data/members";
import type { SignupMode } from "@/lib/data/signup";

const STATE: Record<Member["mt5State"], [string, string]> = {
  none: ["MT5 not added yet", "text-muted"],
  waiting: ["MT5 waiting to start", "text-warn"],
  starting: ["MT5 starting", "text-warn"],
  running: ["MT5 connected", "text-gain"],
  full: ["Server is full", "text-loss"],
  failed: ["MT5 not connected", "text-loss"],
};

/** The owner's list of people: add by email, pass the link on, remove. */
export function UsersPanel({ members, signups }: { members: Member[]; signups: SignupMode }) {
  const [result, add, adding] = useActionState<UserResult | null, FormData>(addUserAction, null);
  const [copied, setCopied] = useState("");
  const active = members.filter((m) => m.active);
  const removed = members.filter((m) => !m.active && !m.pending);
  const waiting = members.filter((m) => m.pending);
  return (
    <div className="grid gap-5">
      <p className="max-w-[70ch] text-sm text-muted">
        Other people see only the gold and Bitcoin pages and trade on their own MT5 demo account. They never see your trades, stock pages or settings.
      </p>
      <Signups mode={signups} />
      {waiting.length > 0 && (
        <div>
          <h3 className="text-sm font-medium">Waiting for you</h3>
          <p className="text-xs text-muted">Emails are not checked. Approve only people you know have signed up.</p>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {waiting.map((m) => <Request key={m.userId} m={m} />)}
          </ul>
        </div>
      )}
      <form action={add} className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 flex-1 basis-56 gap-1 text-xs text-muted">
          Or add someone by email
          <input name="email" type="email" autoComplete="off" required className="text-sm" />
        </label>
        <button disabled={adding} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
          {adding ? "Making the link…" : "Add and get link"}
        </button>
      </form>
      {result && (
        <div role={result.ok ? "status" : "alert"} className={`grid gap-2 text-sm ${result.ok ? "" : "text-loss"}`}>
          <p>{result.link ? <><b>{result.email}</b>: {result.message}</> : result.message}</p>
          {result.link && (
            <div className="flex flex-wrap items-center gap-2">
              <input readOnly value={result.link} aria-label="Sign-up link" onFocus={(e) => e.target.select()} className="min-w-0 flex-1 basis-56 text-xs" />
              <button type="button" className="rounded-md border border-line px-3 py-2 text-sm hover:bg-panel-2"
                onClick={() => navigator.clipboard.writeText(result.link!).then(() => setCopied(result.link!), () => setCopied(""))}>
                {copied === result.link ? "Copied" : "Copy link"}
              </button>
            </div>
          )}
        </div>
      )}
      {active.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {active.map((m) => <Person key={m.userId} m={m} add={add} busy={adding} />)}
        </ul>
      )}
      {removed.length > 0 && <p className="text-xs text-muted">Removed: {removed.map((m) => m.email).join(", ")}. Add the email again to let them back in.</p>}
    </div>
  );
}

function Signups({ mode }: { mode: SignupMode }) {
  const [message, setMessage] = useState<UserResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-1">
      <label className="grid max-w-sm gap-1 text-xs text-muted">
        New people who sign up
        <select key={mode} defaultValue={mode} disabled={pending} className="text-sm"
          onChange={(e) => { const next = e.target.value; start(async () => setMessage(await setSignupsAction(next))); }}>
          <option value="ask">Wait for my approval</option>
          <option value="open">Get in at once, whoever they are</option>
          <option value="off">Cannot sign up</option>
        </select>
      </label>
      {message && <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-muted" : "text-loss"}`}>{message.message}</p>}
    </div>
  );
}

function Request({ m }: { m: Member }) {
  const [message, setMessage] = useState<UserResult | null>(null);
  const [pending, start] = useTransition();
  const answer = (yes: boolean) => start(async () => setMessage(await answerSignupAction(m.userId, yes)));
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
      <p className="min-w-0 truncate font-medium">{m.email}</p>
      <div className="flex gap-2">
        <button type="button" disabled={pending} onClick={() => answer(true)} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-panel-2 disabled:opacity-50">Approve</button>
        <button type="button" disabled={pending} onClick={() => answer(false)} className="rounded-md px-3 py-1.5 text-xs text-loss hover:bg-loss/10 disabled:opacity-50">Decline</button>
      </div>
      {message && !message.ok && <p role="alert" className="basis-full text-xs text-loss">{message.message}</p>}
    </li>
  );
}

function Person({ m, add, busy }: { m: Member; add: (f: FormData) => void; busy: boolean }) {
  const [sure, setSure] = useState(false);
  const [message, setMessage] = useState<UserResult | null>(null);
  const [pending, start] = useTransition();
  const [text, tone] = STATE[m.mt5State];
  return (
    <li className="grid gap-2 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{m.email}</p>
          <p className={`text-xs ${tone}`}>{text}</p>
        </div>
        <div className="flex gap-2">
          {sure ? (
            <>
              <button type="button" disabled={pending} onClick={() => start(async () => setMessage(await removeUserAction(m.userId)))}
                className="rounded-md border border-loss/40 px-3 py-1.5 text-xs text-loss hover:bg-loss/10 disabled:opacity-50">
                {pending ? "Removing…" : "Yes, remove"}
              </button>
              <button type="button" disabled={pending} onClick={() => setSure(false)} className="rounded-md px-3 py-1.5 text-xs text-muted hover:bg-panel-2">Cancel</button>
            </>
          ) : (
            <>
              <form action={add}>
                <input type="hidden" name="email" value={m.email} />
                <button disabled={busy} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-panel-2 disabled:opacity-50">New password link</button>
              </form>
              <button type="button" onClick={() => setSure(true)} className="rounded-md px-3 py-1.5 text-xs text-loss hover:bg-loss/10">Remove</button>
            </>
          )}
        </div>
      </div>
      {m.mt5Note && <p className="text-xs text-muted">{m.mt5Note}</p>}
      {sure && !message && <p className="text-xs text-muted">Their access ends at once and their saved MT5 password is deleted. Open demo trades stay at their broker with their stop and target.</p>}
      {message && <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-muted" : "text-loss"}`}>{message.message}</p>}
    </li>
  );
}
