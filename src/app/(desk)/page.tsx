import { Suspense } from "react";
import { connection } from "next/server";
import type { Trade } from "@/lib/types";
import { getDesk } from "@/lib/data";
import { limitsUsed, isClosed } from "@/lib/review";
import { maxLossAtStop, openResult, progressBetween } from "@/lib/r";
import { NY, formatIn, zonedParts } from "@/lib/market-clock";
import { holdTime, price, rMultiple, tone, usd } from "@/lib/format";
import { Empty, LoadingBlock, Meter, PageHeader, Panel, Result } from "@/components/ui";
import { FlatByCountdown, MarketClockCard } from "@/components/clock";

export default function TodayPage() {
  return (
    <>
      <PageHeader title="Today" />
      <Panel className="mb-4">
        <MarketClockCard />
      </Panel>
      <Suspense fallback={<LoadingBlock />}>
        <TodayContent />
      </Suspense>
    </>
  );
}

async function TodayContent() {
  await connection();
  const now = new Date();
  const desk = await getDesk(now);
  const nyDate = zonedParts(now).date;
  const limits = limitsUsed(desk.trades, desk.settings, nyDate);
  const today = desk.trades.filter((t) => t.date === nyDate);
  const open = desk.trades.filter((t) => !isClosed(t));
  const closed = today.filter(isClosed);

  return (
    <div className="grid gap-4">
      <Panel title="Daily limits">
        <div className="grid gap-4 sm:grid-cols-3">
          <Meter label="Trades used" used={limits.tradesUsed} limit={limits.maxTrades} format={(n) => String(n)} />
          <Meter label="Daily risk used" used={limits.riskUsed} limit={limits.maxDailyLoss} format={(n) => usd(n)} />
          <div>
            <div className="text-xs text-muted">Max loss per trade</div>
            <div className="num mt-0.5 font-semibold">{usd(limits.maxLossPerTrade)}</div>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">
          Entry window {desk.settings.entryWindowStart}–{desk.settings.entryWindowEnd} ET · {desk.settings.paper ? "Paper" : "Live"}
        </p>
      </Panel>

      <section aria-labelledby="open-h">
        <h2 id="open-h" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
          Open positions ({open.length})
        </h2>
        {open.length === 0 ? (
          <Panel>
            <Empty>No open positions.</Empty>
          </Panel>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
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
              <li key={t.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  <span className="font-semibold">{t.symbol}</span>{" "}
                  <span className="text-muted">
                    {t.exitReason} · {holdTime(t.enteredAt, t.exitedAt)}
                  </span>
                </span>
                <Result r={t.resultR} usd={t.resultUsd} />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex justify-between border-t border-line pt-3 text-sm">
          <span className="text-muted">Day total</span>
          <span className="num">
            <span className={`font-semibold ${tone(limits.realisedR)}`}>{rMultiple(limits.realisedR)}</span>{" "}
            <span className={`text-xs ${tone(limits.realisedUsd)}`}>{usd(limits.realisedUsd, true)}</span>
          </span>
        </div>
      </Panel>

      <p className="text-xs text-muted">
        {desk.lastSyncAt
          ? `Fills synced from the broker at ${formatIn(new Date(desk.lastSyncAt), NY)} ET.`
          : "The worker has not synced fills yet."}
      </p>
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
          <div className="text-lg font-semibold">
            {t.symbol} <span className="text-sm font-normal text-muted">× {t.qty}</span>
          </div>
          <div className="text-xs text-muted">{t.setup}</div>
        </div>
        <div className="text-right">
          <Result r={result.r} usd={result.usd} />
          <div className="text-xs text-muted">unrealised</div>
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
          <div className="relative h-2 rounded-full bg-gradient-to-r from-loss/40 via-panel-2 to-gain/40">
            <span className="absolute top-[-3px] h-3.5 w-px bg-muted" style={{ left: `${entryAt * 100}%` }} title="Entry" />
            <span
              className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-ink"
              style={{ left: `${at * 100}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-muted">
            <span>stop</span>
            <span>target</span>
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
        <button
          disabled
          title="The Close position ticket arrives with the Order desk in Phase 2"
          className="rounded-md border border-line px-3 py-1.5 text-xs text-muted disabled:cursor-not-allowed"
        >
          Close position · Phase 2
        </button>
      </div>
    </Panel>
  );
}
