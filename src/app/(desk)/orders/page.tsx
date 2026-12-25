import type { Metadata } from "next";
import { ownerOnly } from "@/lib/access";
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { LiveRefresh } from "@/components/live-refresh";
import type { OrderTicket, PlanRow } from "@/lib/types";
import { listPlans } from "@/lib/data/desk";
import { ReplayView } from "@/components/replay-panel";
import { getDesk } from "@/lib/data";
import { accountOf, broker } from "@/lib/broker";
import { refreshOrders } from "@/lib/desk/tickets";
import { describe } from "@/lib/desk/risk";
import { NY, formatIn, zonedParts } from "@/lib/market-clock";
import { isClosed } from "@/lib/review";
import { openResult } from "@/lib/r";
import { price } from "@/lib/format";
import { Empty, LoadingBlock, PageHeader, Panel, Result } from "@/components/ui";
import { ApproveReject, CancelEntryButton, CloseButton } from "@/components/ticket-buttons";

export const metadata: Metadata = { title: "Order desk" };

export default function OrdersPage() {
  return (
    <>
      <PageHeader title="Order desk">
        <LiveRefresh />
        <Link href="/plan" className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-panel-2">
          New plan
        </Link>
      </PageHeader>
      <Suspense fallback={<LoadingBlock />}>
        <Desk />
      </Suspense>
    </>
  );
}

const STATUS_TONE: Record<string, string> = {
  filled: "text-gain",
  submitted: "text-accent",
  submitting: "text-accent",
  failed: "text-loss",
  rejected: "text-muted",
  expired: "text-muted",
  canceled: "text-muted",
};

async function Desk() {
  await connection();
  await ownerOnly();
  const now = new Date();
  const [orders, desk] = await Promise.all([refreshOrders(now), getDesk(now)]);
  const b = broker(accountOf(desk.settings.paper));
  const nyDate = zonedParts(now).date;
  const waiting = orders.filter((o) => o.status === "waiting");
  const placed = orders.filter((o) => o.status !== "waiting");
  const open = desk.trades.filter((t) => !isClosed(t));
  const planDates = [...new Set(waiting.map((o) => o.payload.date))];
  const plans = new Map<string, PlanRow>();
  for (const list of await Promise.all(planDates.map((d) => listPlans(d)))) for (const p of list) plans.set(p.id, p);

  return (
    <div className="grid gap-4">
      {!b && (
        <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">
          No Alpaca {desk.settings.paper ? "paper" : "live"} keys on the server. Approving a ticket will not send anything.
        </p>
      )}
      {!desk.settings.paper && (
        <p className="rounded-md border border-loss/50 bg-loss/10 px-3 py-2 text-sm font-semibold text-loss">
          LIVE: new tickets go to your live Alpaca account and use real money. Each one still needs its own Approve.
        </p>
      )}
      {b?.kind === "simulated" && (
        <p className="rounded-md border border-line bg-panel-2 px-3 py-2 text-xs text-muted">
          Demo mode: orders go to a simulated broker. Limit entries fill at once at their limit; stop-limit entries stay working.
        </p>
      )}

      <section aria-labelledby="waiting-h">
        <h2 id="waiting-h" className="mb-2 section-label">
          Waiting for approval ({waiting.length})
        </h2>
        {waiting.length === 0 ? (
          <Panel>
            <Empty>No tickets waiting. Make one in the Planner, or close a position below.</Empty>
          </Panel>
        ) : (
          <div className="grid gap-3">
            {waiting.map((o) => (
              <WaitingTicket key={o.id} o={o} stale={o.payload.date !== nyDate} plan={o.planId ? plans.get(o.planId) : undefined} />
            ))}
          </div>
        )}
      </section>

      <Panel title={`Open positions (${open.length})`}>
        {open.length === 0 ? (
          <Empty>No open positions.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {open.map((t) => {
              const r = openResult(t.entryPrice, t.lastPrice ?? t.entryPrice, t.qty, t.stop);
              return (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                  <span>
                    <span className="font-semibold">{t.symbol}</span> <span className="text-muted">× {t.qty} at {price(t.entryPrice)} · stop {price(t.stop)} · target {price(t.target)}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <Result r={r.r} usd={r.usd} />
                    <CloseButton symbol={t.symbol} compact />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">Close cancels the stop and target first, then sells at market. Limits never block an exit; it still needs your Approve.</p>
      </Panel>

      <Panel title="Placed and past tickets (7 days)">
        {placed.length === 0 ? (
          <Empty>Nothing sent yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {placed.map((o) => (
              <li key={o.id} className="grid gap-1 py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span>{describe(o.payload)}</span>
                  <span className={`rounded-full bg-panel-2 px-2 py-0.5 text-xs font-medium capitalize ${STATUS_TONE[o.status] ?? ""}`}>{o.status}</span>
                </div>
                <div className="num flex flex-wrap gap-x-4 text-xs text-muted">
                  <span>Made {formatIn(new Date(o.createdAt), NY, true)} ET</span>
                  {o.approvedAt && <span>Approved {formatIn(new Date(o.approvedAt), NY)} ET</span>}
                  {o.brokerStatus && <span>Broker: {o.brokerStatus}</span>}
                  {o.legs.map((l) => (
                    <span key={l.id}>
                      {l.type} {price(l.price)}: {l.status}
                    </span>
                  ))}
                  <span title={o.fingerprint}>#{o.fingerprint.slice(0, 8)}</span>
                </div>
                {o.error && <p className="text-xs text-loss">{o.error}</p>}
                {o.kind === "entry" && o.status === "submitted" && !["filled", "partially_filled"].includes(o.brokerStatus ?? "") && (
                  <CancelEntryButton orderId={o.id} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function WaitingTicket({ o, stale, plan }: { o: OrderTicket; stale: boolean; plan?: PlanRow }) {
  const replay = plan?.replay;
  const label = describe(o.payload);
  return (
    <Panel className={o.kind === "flatten" ? "border-loss/40" : ""}>
      <p className="text-base font-medium">{label}</p>
      <div className="num mt-1 flex flex-wrap gap-x-4 text-xs text-muted">
        <span>Made {formatIn(new Date(o.createdAt), NY)} ET</span>
        <span title={o.fingerprint}>Fingerprint #{o.fingerprint.slice(0, 8)}</span>
        {stale && <span className="text-warn">From an earlier day: it will expire</span>}
      </div>
      {o.riskVerdict && (
        <div className="mt-3 text-sm">
          <span className={`font-semibold ${o.riskVerdict === "PASS" ? "text-gain" : "text-loss"}`}>Last check: {o.riskVerdict}</span>
          {o.checkedAt && <span className="text-muted"> at {formatIn(new Date(o.checkedAt), NY)} ET</span>}
          {o.riskReasons.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-loss">
              {o.riskReasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {o.kind === "entry" && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer">
            Replay odds:{" "}
            {!replay ? (
              <span className="text-muted">none saved with this plan</span>
            ) : replay.ok ? (
              <span className="font-semibold">{replay.verdict}</span>
            ) : (
              <span className="text-muted">{replay.message}</span>
            )}
          </summary>
          {replay?.ok && (
            <div className="mt-2">
              <ReplayView r={replay} />
            </div>
          )}
        </details>
      )}
      <div className="mt-3">
        <ApproveReject id={o.id} label={label} />
      </div>
      <p className="mt-2 text-xs text-muted">Approve runs the risk check again now, then sends this one order. Nothing is sent without it.</p>
    </Panel>
  );
}
