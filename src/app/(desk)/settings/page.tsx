import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getDesk, isDemo } from "@/lib/data";
import { liveGate } from "@/lib/review";
import { rMultiple } from "@/lib/format";
import { LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { SettingsForm } from "@/components/settings-form";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <Suspense fallback={<LoadingBlock />}>
        <SettingsContent />
      </Suspense>
    </>
  );
}

async function SettingsContent() {
  await connection();
  const desk = await getDesk(new Date());
  const gate = liveGate(desk.trades);
  const brokerReady = Boolean(process.env.ALPACA_PAPER_KEY_ID);

  return (
    <div className="grid gap-4">
      <Panel>
        <SettingsForm settings={desk.settings} />
      </Panel>

      <Panel title="Broker connection">
        <p className="text-sm">
          Alpaca paper ·{" "}
          {isDemo() ? (
            <span className="text-muted">not connected in demo mode</span>
          ) : brokerReady ? (
            <span className="text-gain">keys set on the server</span>
          ) : (
            <span className="text-warn">no keys set</span>
          )}
        </p>
        <p className="mt-2 text-xs text-muted">
          Keys live only in server environment variables and the worker&apos;s secrets, never in the browser or the database. Live keys
          are added only after the paper review.
        </p>
      </Panel>

      <Panel title="Paper or live">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <span className="font-semibold">Paper</span> · live is locked until 40+ paper trades average above 0R ({gate.trades} of 40,
            average {rMultiple(gate.avgR)}).
          </p>
          <button disabled className="rounded-md border border-line px-3 py-1.5 text-sm text-muted disabled:cursor-not-allowed">
            Switch to live · locked
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">
          The database refuses the switch too, so it cannot be turned on by mistake. The typed confirmation arrives with Phase 4.
        </p>
      </Panel>
    </div>
  );
}
