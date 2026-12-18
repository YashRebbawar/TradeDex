"use client";

import { useState, useTransition } from "react";
import { watchdogTestAction } from "@/app/(desk)/health-actions";

export function WatchdogTest() {
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setMsg(await watchdogTestAction()))}
        className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-panel-2 disabled:opacity-50"
      >
        {pending ? "Sending…" : "Send a test email"}
      </button>
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? "text-gain" : "text-warn"}`}>
          {msg.message}
        </p>
      )}
    </div>
  );
}
