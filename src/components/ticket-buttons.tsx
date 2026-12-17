"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveAction, cancelEntryAction, flattenAction, rejectAction } from "@/app/(desk)/desk-actions";
import type { Outcome } from "@/lib/desk/tickets";

function Result({ out }: { out: Outcome | null }) {
  if (!out) return null;
  return (
    <div role="status" className={`mt-2 text-sm ${out.ok ? "text-gain" : "text-loss"}`}>
      {out.message}
      {out.reasons && out.reasons.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs">
          {out.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Approve sends this one ticket, after the server runs the risk check again. */
export function ApproveReject({ id, label }: { id: string; label: string }) {
  const [out, setOut] = useState<Outcome | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (fn: (id: string) => Promise<Outcome>) =>
    start(async () => {
      setOut(await fn(id));
      router.refresh();
    });
  return (
    <div>
      <div className="flex gap-2">
        <button
          onClick={() => run(approveAction)}
          disabled={pending}
          aria-label={`Approve: ${label}`}
          className="rounded-md bg-gain px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50"
        >
          {pending ? "Checking…" : "Approve"}
        </button>
        <button
          onClick={() => run(rejectAction)}
          disabled={pending}
          aria-label={`Reject: ${label}`}
          className="rounded-md border border-line px-4 py-2 text-sm hover:bg-panel-2 disabled:opacity-50"
        >
          Reject
        </button>
      </div>
      <Result out={out} />
    </div>
  );
}

/** Builds a closing ticket; it still waits for Approve. */
export function CloseButton({ symbol, compact = false }: { symbol: string; compact?: boolean }) {
  const [out, setOut] = useState<Outcome | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className={compact ? "text-right" : ""}>
      <button
        onClick={() =>
          start(async () => {
            const r = await flattenAction(symbol);
            setOut(r);
            if (r.ok) router.push("/orders");
          })
        }
        disabled={pending}
        className="rounded-md border border-loss/50 px-3 py-1.5 text-xs font-medium text-loss hover:bg-loss/10 disabled:opacity-50"
      >
        {pending ? "Making ticket…" : "Close position"}
      </button>
      {out && !out.ok && <Result out={out} />}
    </div>
  );
}

export function CancelEntryButton({ orderId }: { orderId: string }) {
  const [out, setOut] = useState<Outcome | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div>
      <button
        onClick={() =>
          start(async () => {
            setOut(await cancelEntryAction(orderId));
            router.refresh();
          })
        }
        disabled={pending}
        className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-panel-2 disabled:opacity-50"
      >
        Cancel entry
      </button>
      <Result out={out} />
    </div>
  );
}
