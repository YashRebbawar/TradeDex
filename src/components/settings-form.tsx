"use client";

import { useActionState } from "react";
import type { Settings } from "@/lib/types";
import { saveSettingsAction, type FormState } from "@/app/(desk)/actions";

type FieldProps = {
  name: keyof Settings;
  label: string;
  hint?: string;
  type?: string;
  step?: string;
  value: string | number;
  errors?: Record<string, string>;
};

function Field({ name, label, hint, type = "number", step, value, errors }: FieldProps) {
  const error = errors?.[name];
  return (
    <label className="grid content-start gap-1 text-xs text-muted">
      {label}
      <input
        name={name}
        type={type}
        step={step}
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        className="num text-sm aria-[invalid]:border-loss"
        required={type !== "email" && name !== "secUserAgent"}
      />
      {error ? <span className="text-loss">{error}</span> : hint && <span>{hint}</span>}
    </label>
  );
}

export function SettingsForm({ settings: s }: { settings: Settings }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSettingsAction, { ok: true, message: "" });
  const e = state.errors;
  return (
    <form action={action} className="grid gap-6">
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Budget and limits</legend>
        <Field name="budget" label="Budget ($)" step="0.01" value={s.budget} errors={e} />
        <Field name="cashBufferPct" label="Cash buffer (%)" step="0.1" value={s.cashBufferPct} errors={e} hint="Kept out of every position" />
        <Field name="maxLossPerTrade" label="Max loss per trade ($)" step="0.01" value={s.maxLossPerTrade} errors={e} />
        <Field name="maxDailyLoss" label="Max daily loss ($)" step="0.01" value={s.maxDailyLoss} errors={e} />
        <Field name="maxTradesPerDay" label="Trades per day" step="1" value={s.maxTradesPerDay} errors={e} />
        <Field name="minRewardRisk" label="Minimum reward:risk" step="0.1" value={s.minRewardRisk} errors={e} />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Time rules (New York time)</legend>
        <Field name="entryWindowStart" label="Entry window opens" type="time" value={s.entryWindowStart} errors={e} />
        <Field name="entryWindowEnd" label="Entry window closes" type="time" value={s.entryWindowEnd} errors={e} />
        <Field name="flatBy" label="Flat by" type="time" value={s.flatBy} errors={e} hint="Every day trade is closed by then" />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Blocked and notifications</legend>
        <label className="grid content-start gap-1 text-xs text-muted sm:col-span-3">
          Blocked tickers
          <input name="blocked" defaultValue={s.blocked.join(", ")} placeholder="GME, AMC" className="text-sm" aria-invalid={e?.blocked ? true : undefined} />
          {e?.blocked ? <span className="text-loss">{e.blocked}</span> : <span>Options, margin and short selling stay off in v1.</span>}
        </label>
        <Field name="timeZone" label="Your time zone" type="text" value={s.timeZone} errors={e} />
        <Field name="notifyEmail" label="Email for alerts and the weekly report" type="email" value={s.notifyEmail} errors={e} />
        <Field name="secUserAgent" label="SEC user agent" type="text" value={s.secUserAgent} errors={e} hint="Name and email SEC EDGAR asks for (Phase 3)" />
      </fieldset>

      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
          {pending ? "Saving…" : "Save settings"}
        </button>
        <span role="status" className={`text-sm ${state.ok ? "text-gain" : "text-loss"}`}>
          {state.message}
        </span>
      </div>
    </form>
  );
}
