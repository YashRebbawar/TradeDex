import type { Metadata } from "next";
import { ownerOnly } from "@/lib/access";
import { Suspense } from "react";
import { connection } from "next/server";
import type { AlertRule } from "@/lib/types";
import { isDemo } from "@/lib/data";
import { listAlerts } from "@/lib/data/desk";
import { NY, formatIn } from "@/lib/market-clock";
import { Empty, LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { AddAlertForm, DeleteAlert, PushToggle } from "@/components/alerts-ui";

export const metadata: Metadata = { title: "Alerts" };

export default function AlertsPage() {
  return (
    <>
      <PageHeader title="Alerts" />
      <Suspense fallback={<LoadingBlock />}>
        <Alerts />
      </Suspense>
    </>
  );
}

function rule(a: AlertRule): string {
  switch (a.type) {
    case "stop":
      return `${a.symbol} at or below the stop ${a.level?.toFixed(2)}`;
    case "target":
      return `${a.symbol} at or above the target ${a.level?.toFixed(2)}`;
    case "above":
      return `${a.symbol} at or above ${a.level?.toFixed(2)}`;
    case "below":
      return `${a.symbol} at or below ${a.level?.toFixed(2)}`;
    case "pct-move":
      return `${a.symbol} moves ${a.level}% from yesterday's close`;
    case "flat-by":
      return `Flat-by ${a.time} ET: close ${a.symbol}`;
    case "time":
      return `${a.time} ET`;
    case "opening-bell":
      return "Opening bell, 09:30 ET";
  }
}

async function Alerts() {
  await connection();
  await ownerOnly();
  const alerts = await listAlerts();
  const live = alerts.filter((a) => !a.firedAt);
  const fired = alerts.filter((a) => a.firedAt).sort((a, b) => (b.firedAt ?? "").localeCompare(a.firedAt ?? ""));

  return (
    <div className="grid gap-4">
      <Panel title="This device">
        <PushToggle vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null} demo={isDemo()} />
        <p className="mt-2 text-xs text-muted">
          The worker checks rules every minute while the market is open and rings each one once, by push, with email as backup.
          {isDemo() && " In demo mode nothing is checked or sent."}
        </p>
      </Panel>

      <Panel title="Add a rule">
        <AddAlertForm />
        <p className="mt-2 text-xs text-muted">Stop, target and flat-by alerts are added from the Planner in one tap.</p>
      </Panel>

      <Panel title={`Waiting to ring (${live.length})`}>
        {live.length === 0 ? (
          <Empty>No alerts set.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {live.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  {rule(a)}
                  <span className="ml-2 text-xs text-muted">
                    {a.channel}
                    {a.date ? ` · ${a.date}` : " · until it rings"}
                  </span>
                </span>
                <DeleteAlert id={a.id} />
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Delivery log">
        {fired.length === 0 ? (
          <Empty>Nothing has rung yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {fired.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 py-2 text-sm">
                <span>{a.note || rule(a)}</span>
                <span className="num text-xs text-muted">
                  {formatIn(new Date(a.firedAt!), NY, true)} ET · {a.channel}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
