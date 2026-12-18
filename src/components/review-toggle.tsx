"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markReviewedAction, type ActionResult } from "@/app/(desk)/review-actions";

/** Marks a closed trade reviewed. Reviewed paper trades count toward the live gate. */
export function ReviewToggle({ id, reviewedAt, symbol }: { id: string; reviewedAt: string | null; symbol: string }) {
  const [out, setOut] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const set = (reviewed: boolean) =>
    start(async () => {
      setOut(await markReviewedAction(id, reviewed));
      router.refresh();
    });
  return (
    <div className="rounded-md border border-line p-3 text-sm">
      {reviewedAt ? (
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-gain">Reviewed {reviewedAt.slice(0, 10)}</span>
          <button onClick={() => set(false)} disabled={pending} className="text-xs text-muted underline disabled:opacity-50">
            Undo
          </button>
        </p>
      ) : (
        <>
          <p className="text-xs text-muted">
            Read the plan against what happened, write what you learned above, then mark it. Reviewed paper trades count toward the live gate.
          </p>
          <button
            onClick={() => set(true)}
            disabled={pending}
            aria-label={`Mark the ${symbol} trade reviewed`}
            className="mt-2 rounded-md border border-line px-3 py-1.5 text-sm hover:bg-panel-2 disabled:opacity-50"
          >
            {pending ? "Saving…" : "Mark reviewed"}
          </button>
        </>
      )}
      {out && !out.ok && (
        <p role="status" className="mt-1 text-xs text-loss">
          {out.message}
        </p>
      )}
    </div>
  );
}
