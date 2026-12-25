import { Suspense } from "react";
import { ownerOnly } from "@/lib/access";
import { connection } from "next/server";
import type { Trade } from "@/lib/types";
import { getDesk } from "@/lib/data";
import { limitsUsed, isClosed } from "@/lib/review";
import { maxLossAtStop, openResult, progressBetween } from "@/lib/r";
import { NY, formatIn, zonedParts } from "@/lib/market-clock";
import { holdTime, price, rMultiple, tone, usd } from "@/lib/format";
import { Empty, Meter, PageHeader, Panel, Result } from "@/components/ui";
import { FlatByCountdown } from "@/components/clock";
import { SessionHero } from "@/components/session";
import { CloseButton } from "@/components/ticket-buttons";
import { LiveRefresh } from "@/components/live-refresh";

export default function TodayPage() {
  return (
    <>
      <PageHeader title="Today">
        <LiveRefresh />
      </PageHeader>
      <Suspense fallback={<div className="glass h-[300px] animate-pulse rounded-[24px]" aria-label="Loading" />}>
        <TodayContent />
      </Suspense>
    </>
  );
}

async function TodayContent() {
  await connection();
  await ownerOnly();
  const now = new Date();
  const desk = await getDesk(now);
  const nyDate = zonedParts(now).date;
  const limits = limitsUsed(desk.trades, desk.settings, nyDate);
  const today = desk.trades.filter((t) => t.date === nyDate);
  const open = desk.trades.filter((t) => !isClosed(t));
  const closed = today.filter(isClosed);

  return (
    <div className="grid gap-5">
      <SessionHero entryStart={desk.settings.entryWindowStart} entryEnd={desk.settings.entryWindowEnd} flatBy={desk.settings.flatBy} />

      <div className="grid gap-5 lg:grid-cols-[1fr_1.6fr]">
        <Panel title="Day so far">
          <div className={`num font-display text-5xl font-semibold tracking-tight ${tone(limits.realisedR)}`}>{rMultiple(limits.realisedR)}</div>
          <div className={`num mt-1 text-sm ${tone(limits.realisedUsd)}`}>{usd(limits.realisedUsd, true)} realised</div>
          <p className="mt-4 text-xs text-muted">
            {open.length} open, {closed.length} closed today. {desk.settings.paper ? "Paper account." : "Live account."}
          </p>
        </Panel>
        <Panel title="Daily limits" aside={<span className="text-xs text-muted">Entries {desk.settings.entryWindowStart}–{desk.settings.entryWindowEnd} ET</span>}>
          <div className="grid gap-5 sm:grid-cols-2">
            <Meter label="Trades used" used={limits.tradesUsed} limit={limits.maxTrades} format={(n) => String(n)} />
            <Meter label="Daily risk used" used={limits.riskUsed} limit={limits.maxDailyLoss} format={(n) => usd(n)} />
          </div>
          <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-4">
            <span className="text-sm">
              <span className="text-muted">Max loss per trade</span> <span className="num font-display text-lg font-semibold">{usd(limits.maxLossPerTrade)}</span>
            </span>
            <span className="text-xs text-muted">Limits stop new entries only. Exits are never blocked.</span>
          </div>
        </Panel>
      </div>

      <section aria-labelledby="open-h">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 id="open-h" className="section-label">
            Open positions <span className="num font-normal text-muted">{open.length}</span>
          </h2>
          <span className="text-xs text-muted">
            {desk.lastSyncAt ? `Fills synced ${formatIn(new Date(desk.lastSyncAt), NY)} ET` : "The worker has not synced fills yet"}
          </span>
        </div>
        {open.length === 0 ? (
          <Empty>Nothing open. Plan a trade in the Planner; it waits at the Order desk for your yes.</Empty>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {open.map((t) => (
              <PositionCard key={t.id} trade={t} flatBy={t.flatBy ?? desk.settings.flatBy} />
            ))}
          </div>
        )}
      </section>

      <Panel title="Closed today">
        {closed.length === 0 ? (
          <Empty>No closed trades today.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {closed.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>
                  <span className="font-display font-semibold">{t.symbol}</span>{" "}
                  <span className="text-muted">
                    {t.exitReason}, held {holdTime(t.enteredAt, t.exitedAt)}
                  </span>
                </span>
                <Result r={t.resultR} usd={t.resultUsd} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function PositionCard({ trade: t, flatBy }: { trade: Trade; flatBy: string }) {
  const last = t.lastPrice ?? t.entryPrice;
  const result = openResult(t.entryPrice, last, t.qty, t.stop);
  const atStop = maxLossAtStop(t.entryPrice, t.stop, t.qty);
  const at = t.stop !== null && t.target !== null ? progressBetween(last, t.stop, t.target) : null;
  const entryAt = t.stop !== null && t.target !== null ? progressBetween(t.entryPrice, t.stop, t.target) : null;

  return (
    <Panel>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-display text-2xl font-semibold tracking-tight">
            {t.symbol} <span className="num text-sm font-normal text-muted">× {t.qty}</span>
          </div>
          <span className="mt-1 inline-block rounded-full bg-panel-2 px-2 py-0.5 text-xs text-muted">{t.setup}</span>
        </div>
        <div className="text-right">
          <div className={`num font-display text-2xl font-semibold ${tone(result.r ?? result.usd)}`}>{rMultiple(result.r)}</div>
          <div className={`num text-xs ${tone(result.usd)}`}>{usd(result.usd, true)} unrealised</div>
        </div>
      </div>

      <dl className="num mt-3 grid grid-cols-4 gap-2 text-sm">
        {[
          ["Entry", price(t.entryPrice)],
          ["Last", price(last)],
          ["Stop", price(t.stop)],
          ["Target", price(t.target)],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>

      {at !== null && entryAt !== null ? (
        <div className="mt-3" aria-label={`Price is ${Math.round(at * 100)}% of the way from stop to target`}>
          <div className="relative h-2.5 rounded-full bg-gradient-to-r from-loss/50 via-panel-2 to-gain/50">
            <span className="absolute top-[-3px] h-3.5 w-px bg-muted" style={{ left: `${entryAt * 100}%` }} title="Entry" />
            <span
              className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-ink"
              style={{ left: `${at * 100}%` }}
            />
          </div>
          <div className="num mt-1.5 flex justify-between text-[11px]">
            <span className="text-loss/90">Stop {price(t.stop)}</span>
            <span className="text-gain/90">Target {price(t.target)}</span>
          </div>
        </div>
      ) : (
        <p className="mt-3 rounded-md bg-loss/10 px-2 py-1.5 text-xs text-loss">No stop set: risk on this trade is unknown.</p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
        <FlatByCountdown flatBy={flatBy} />
        <span className="num text-xs text-muted">Max loss at stop {usd(atStop)}</span>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="num text-[11px] text-muted">
          {t.lastPriceAt ? `Price as of ${formatIn(new Date(t.lastPriceAt), NY)} ET` : "No price yet"}
          {t.paper && " · paper"}
        </span>
        <CloseButton symbol={t.symbol} compact />
      </div>
    </Panel>
  );
}
