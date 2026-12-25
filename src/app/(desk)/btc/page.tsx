import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Empty, LoadingBlock, PageHeader, Panel, Stat } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { ist, tone, usd } from "@/components/gold-account-ui";
import { getBtc, type BtcState } from "@/lib/data/btc";
import { BTC_FRAME, BTC_TIMEFRAMES, type BtcSignal } from "@/lib/btc";
import { mt5Result, type Mt5Result } from "@/lib/gold-mt5";

export const metadata: Metadata = { title: "Bitcoin signals" };

const STALE_MS = 12 * 60_000;
const RESULT: Record<BtcSignal["outcome"], string> = { open: "Open", tp1: "First target", tp2: "Second target", tp3: "Last target", stop: "Stopped", expired: "Time limit" };
const TREND = { up: "Up", down: "Down", flat: "Flat" };
const price = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });

export default function BtcPage() {
  return (
    <>
      <PageHeader title="Bitcoin signals" about="Bitcoin breakouts in the direction of the trend, read from your MT5 broker's prices day and night.">
        <LiveRefresh tables={["btc_state", "btc_signals", "btc_mt5_trades"]} />
      </PageHeader>
      <Suspense fallback={<LoadingBlock />}>
        <BtcContent />
      </Suspense>
    </>
  );
}

async function BtcContent() {
  await connection();
  const now = new Date();
  const { state, signals, mt5, demo } = await getBtc(now);
  const open = signals.filter((s) => s.outcome === "open");
  const closed = signals.filter((s) => s.outcome !== "open");
  return (
    <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
      {demo && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Demo data, made up. Prices and signals here are samples.</p>}
      {state?.lastError && <p role="alert" className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Last read failed, trying again: {state.lastError}</p>}
      {state?.readAt ? <Now state={state} now={now} /> : (
        <Panel title="Not running yet">
          <p className="text-sm text-muted">The desk reads Bitcoin from your MT5 demo account. It starts at the next 5-minute mark once the server is updated and MT5 is connected.</p>
        </Panel>
      )}
      {open.map((s) => (
        <SignalCard key={s.id} s={s} mt5={mt5Result(s, mt5.trades, now)} />
      ))}
      <Panel title="Past signals">
        {closed.length === 0 ? <Empty>No finished signals yet.</Empty> : (
          <ul className="divide-y divide-line">
            {closed.slice(0, 30).map((s) => {
              const m = mt5Result(s, mt5.trades, now);
              return (
                <li key={s.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p>
                      <span className={s.side === "buy" ? "text-gain" : "text-loss"}>{s.side === "buy" ? "Buy" : "Sell"}</span> at <span className="num">{price(s.entry)}</span>
                      <span className="text-muted"> {BTC_FRAME[s.timeframe].label}</span>
                    </p>
                    <p className="text-xs text-muted">{RESULT[s.outcome]}, {ist(s.createdAt)} IST</p>
                    {m && <p className="text-xs text-muted">MT5 demo: {m.text}</p>}
                  </div>
                  <span className={`num shrink-0 font-medium ${tone(s.pnlUsd)}`}>{s.pnlUsd === null ? "–" : usd(s.pnlUsd)}</span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">Amounts are the paper account&apos;s, at 0.01 BTC after the spread.</p>
      </Panel>
      <p className="text-xs text-muted">Signals follow fixed rules and are not a forecast or advice. No new signals around major US news.</p>
    </div>
  );
}

function Now({ state, now }: { state: BtcState; now: Date }) {
  const stale = now.getTime() - new Date(state.readAt!).getTime() > STALE_MS;
  const mood = state.mood;
  return (
    <Panel title="Now" aside={<span className={`text-xs ${stale ? "text-warn" : "text-muted"}`}>{stale ? "Out of date, last read" : "Read"} {ist(state.readAt!)} IST</span>}>
      <div className="grid gap-5">
        <div className="flex flex-wrap gap-x-10 gap-y-4">
          <Stat label="Bitcoin" value={state.price === null ? "–" : `$${price(state.price)}`} sub={state.spread === null ? undefined : `broker's spread $${state.spread.toFixed(2)}`} />
          {mood && (
            <Stat
              label="Market mood"
              value={`${mood.label} ${mood.score}`}
              sub={`out of 100. ${mood.above200 ? "Above" : "Below"} its 200-day average, ${Math.abs(mood.drop * 100).toFixed(0)}% under the year's high. For information only.`}
              className="min-w-0 max-w-sm"
            />
          )}
        </div>
        <ul className="divide-y divide-line border-t border-line">
          {BTC_TIMEFRAMES.map((tf) => {
            const v = state.frames[tf];
            return (
              <li key={tf} className="grid gap-1 py-3 text-sm sm:grid-cols-[7rem_6rem_1fr] sm:gap-4">
                <span className="font-medium">{BTC_FRAME[tf].label}</span>
                <span className={v?.trend === "up" ? "text-gain" : v?.trend === "down" ? "text-loss" : "text-muted"}>{v?.trend ? `Trend ${TREND[v.trend].toLowerCase()}` : "–"}</span>
                <span className={v?.state === "signal" ? "text-ink" : "text-muted"}>{v?.reason ?? "Read when its next candle closes."}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </Panel>
  );
}

function SignalCard({ s, mt5 }: { s: BtcSignal; mt5: Mt5Result | null }) {
  const buy = s.side === "buy";
  const levels: [string, number, string][] = [["Entry", s.entry, ""], ["Stop", s.stop, "text-loss"], ["First target", s.tp[0], "text-gain"], ["Second target", s.tp[1], "text-gain"], ["Last target", s.tp[2], "text-gain"]];
  return (
    <Panel title={`Open signal, ${BTC_FRAME[s.timeframe].label}`} aside={<span className="text-xs text-muted">{ist(s.createdAt)} IST</span>}>
      <div className="grid gap-4">
        <p className={`font-display text-2xl font-semibold ${buy ? "text-gain" : "text-loss"}`}>{buy ? "Buy Bitcoin" : "Sell Bitcoin"}</p>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-5">
          {levels.map(([label, n, c]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className={`num text-lg font-semibold ${c}`}>{price(n)}</dd>
            </div>
          ))}
        </dl>
        <p className="max-w-[75ch] text-sm text-muted">{s.reasoning}</p>
        {mt5 && (
          <p className="text-sm">
            <span className={mt5.traded ? "text-gain" : "text-warn"}>{mt5.traded ? "Traded on MT5 demo" : "Not traded on MT5 demo"}</span>: {mt5.text}
          </p>
        )}
      </div>
    </Panel>
  );
}
