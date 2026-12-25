import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { Empty, LoadingBlock, PageHeader, Panel, Stat } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { CandleCountdown, LevelRange, LivePrice, MarketLiveProvider, SignalLive } from "@/components/market-live";
import { Checks, Fact, LevelTiles, Mt5Line, NewsPause, SignalGroups, SignalRow } from "@/components/signal-bits";
import { TradingViewChart } from "@/components/tradingview-chart";
import { ist, tone, usd } from "@/components/gold-account-ui";
import { getBtc, type BtcMood, type BtcState, type BtcView } from "@/lib/data/btc";
import { BTC_FRAME, BTC_LADDER, BTC_LOTS, BTC_TIMEFRAMES, type BtcSignal, type BtcTimeframe } from "@/lib/btc";
import { isMember, memberSince } from "@/lib/access";
import { mt5Result, splitSignals, type Mt5Result } from "@/lib/gold-mt5";
import { listMacroEvents } from "@/lib/data/calendars";
import type { MacroEvent } from "@/lib/calendar";

export const metadata: Metadata = { title: "Bitcoin signals" };

const STALE_MS = 12 * 60_000;
/** Largest loss at the stop the MT5 trader accepts, as a share of the balance (MARKET in worker/desk_worker/btc.py). */
const MAX_RISK = 0.04;
const RESULT: Record<BtcSignal["outcome"], string> = { open: "Open", tp1: "Reached target 1", tp2: "Reached target 2", tp3: "Reached target 3", stop: "Hit the stop", expired: "Closed at the time limit" };
const TREND = { up: "Up", down: "Down", flat: "Flat" };
const price = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const rText = (r: number) => `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}x risk`;

export default function BtcPage() {
  return (
    <>
      <PageHeader title="Bitcoin signals" about="Live Bitcoin, what the bot is waiting for on each timeframe, and every signal it has given.">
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
  const [member, since, { state, signals, mt5, demo }, events] = await Promise.all([isMember(), memberSince(), getBtc(now), listMacroEvents(now).catch(() => null)]);
  const groups = splitSignals(signals, mt5.trades, since);
  const card = (s: BtcSignal, stopNow: number | null = null) => <SignalCard key={s.id} s={s} mt5={mt5Result(s, mt5.trades, now, since)} stopNow={stopNow} last={state?.price ?? null} />;
  const closed = signals.filter((s) => s.outcome !== "open");
  return (
    <MarketLiveProvider url="/btc/live">
      <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
        {demo && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Demo data, made up. Prices and signals here are samples.</p>}
        {state?.lastError && <p role="alert" className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Last read failed, trying again: {state.lastError}</p>}
        <Hero state={state} ongoing={groups.ongoing.length} fresh={groups.fresh.length} events={events} now={now} />
        <SignalGroups ongoing={groups.ongoing.map(({ s, trade }) => card(s, trade.sl))} fresh={groups.fresh.map((s) => card(s))} finished={groups.finished.map((s) => card(s))} earlier={groups.earlier.map((s) => card(s))} />
        <TradingViewChart market="btc" />
        {state?.readAt ? (
          <section aria-labelledby="waiting">
            <h2 id="waiting" className="section-label mb-3 mt-2">What the bot is waiting for</h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
              {BTC_TIMEFRAMES.map((tf) => (
                <FrameCard key={tf} tf={tf} v={state.frames[tf]} traded={mt5.on && state.tradeFrames.includes(tf)} last={state.price} balance={mt5.status?.balance ?? null} />
              ))}
            </div>
          </section>
        ) : (
          <Panel title="Not running yet">
            <p className="text-sm text-muted">The desk reads Bitcoin from your MT5 demo account. It starts at the next 5-minute mark once MT5 is connected.</p>
          </Panel>
        )}
        <History closed={closed} member={member} result={(s) => mt5Result(s, mt5.trades, now, since)} />
        <p className="text-xs text-muted">
          The live price is Coinbase&apos;s, from TradingView. Signals and trades use your broker&apos;s price, which can differ by some dollars, so live results are
          estimates. Signals follow fixed rules and are not a forecast or advice.
        </p>
      </div>
    </MarketLiveProvider>
  );
}

function Hero({ state, ongoing, fresh, events, now }: { state: BtcState | null; ongoing: number; fresh: number; events: MacroEvent[] | null; now: Date }) {
  const stale = !state?.readAt || now.getTime() - new Date(state.readAt).getTime() > STALE_MS;
  return (
    <section className="glass spotlight rounded-[24px] p-5 md:p-7" aria-label="Bitcoin now">
      <div className="grid gap-6 md:grid-cols-[1fr_minmax(0,20rem)] md:items-center">
        <LivePrice fallback={state?.price ?? null} fallbackName="Broker's last price" />
        {state?.mood ? <Mood mood={state.mood} /> : <p className="text-sm text-muted">The market mood appears after the next full hour.</p>}
      </div>
      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-5 text-sm md:grid-cols-4">
        <Fact label="Ongoing trades" value={ongoing ? String(ongoing) : "None"} note={`${fresh || "no"} new signal${fresh === 1 ? "" : "s"}`} />
        <Fact label="Broker's price" value={state?.price == null ? "–" : price(state.price)} note={state?.spread == null ? undefined : `spread $${state.spread.toFixed(2)}`} />
        <Fact label="Last read" value={state?.readAt ? `${ist(state.readAt)} IST` : "Not yet"} warn={stale} note={stale && state?.readAt ? "out of date" : undefined} />
        <NewsPause events={events} now={now} />
      </dl>
    </section>
  );
}

function Mood({ mood }: { mood: BtcMood }) {
  return (
    <div>
      <p className="flex items-baseline justify-between text-sm">
        <span className="text-muted">Market mood</span>
        <span className="font-semibold">{mood.label} <span className="num font-normal text-muted">{mood.score} of 100</span></span>
      </p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-panel-2" aria-hidden>
        <div className="h-full rounded-full bg-accent" style={{ width: `${mood.score}%` }} />
      </div>
      <p className="mt-2 text-xs text-muted">
        {mood.above50 ? "Above" : "Below"} its 50-day average and {mood.above200 ? "above" : "below"} its 200-day. {mood.month >= 0 ? "Up" : "Down"}{" "}
        {Math.abs(mood.month * 100).toFixed(0)}% in 30 days, {Math.abs(mood.drop * 100).toFixed(0)}% under the year&apos;s high. It does not decide trades.
      </p>
    </div>
  );
}

function FrameCard({ tf, v, traded, last, balance }: { tf: BtcTimeframe; v: BtcView | undefined; traded: boolean; last: number | null; balance: number | null }) {
  const f = BTC_FRAME[tf];
  const risk = v?.atr ? v.atr * 2 : null;
  const tooBig = traded && risk !== null && balance !== null && risk * BTC_LOTS > balance * MAX_RISK;
  const checks = v?.trend
    ? [
        { ok: v.trend !== "flat", text: `${f.above[0].toUpperCase()}${f.above.slice(1)} trend: ${TREND[v.trend].toLowerCase()}` },
        { ok: (v.adx ?? 0) >= f.minAdx, text: f.minAdx ? `Trend strength ${v.adx?.toFixed(0)}, needs ${f.minAdx}` : `Trend strength ${v.adx?.toFixed(0)}, no minimum` },
        { ok: v.state === "signal", text: v.state === "signal" ? "Candle closed past the level" : "Candle has not closed past the level" },
      ]
    : [];
  return (
    <section className={`glass rounded-2xl p-5 ${v?.state === "signal" ? "ring-1 ring-accent/50" : ""}`} aria-label={`${f.label} reading`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-semibold">{f.label}</h3>
          <p className="text-xs text-muted">Candle closes in <CandleCountdown minutes={f.minutes} /></p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs ${traded ? "bg-gain/12 text-gain" : "bg-panel-2 text-muted"}`}>{traded ? "Traded on MT5" : "Signal only"}</span>
      </div>
      {!v?.trend || v.high === undefined || v.low === undefined ? (
        <p className="text-sm text-muted">{v?.reason ?? "Read when its next candle closes."}</p>
      ) : (
        <div className="grid gap-4">
          <LevelRange
            low={v.low} high={v.high} lowName="Sell level" highName="Buy level" last={last}
            watch={v.trend === "up" ? "high" : v.trend === "down" ? "low" : null}
            none="No clear trend, so neither level counts now." past="Price is past the level. The candle must close there."
          />
          <Checks items={checks} />
          <p className="text-sm text-muted">{v.reason}</p>
          {risk && (
            <dl className="grid grid-cols-3 gap-3 border-t border-line pt-3 text-sm">
              <Fact label="Stop distance" value={`$${price(risk)}`} />
              <Fact label={`Risk at ${BTC_LOTS} lot`} value={`$${(risk * BTC_LOTS).toFixed(2)}`} />
              <Fact label="Target 1 pays" value={`$${(risk * 1.5 * BTC_LOTS).toFixed(2)}`} note="if all closed there" />
            </dl>
          )}
          {tooBig && <p className="text-sm text-warn">At this size the stop risks over 4% of your balance, so MT5 would skip the trade.</p>}
        </div>
      )}
    </section>
  );
}

function SignalCard({ s, mt5, stopNow, last }: { s: BtcSignal; mt5: Mt5Result | null; stopNow: number | null; last: number | null }) {
  const buy = s.side === "buy";
  const f = BTC_FRAME[s.timeframe];
  const cash = (r: number) => `$${(r * s.risk * BTC_LOTS).toFixed(2)}`;
  const levels = [
    { label: "Entry", value: s.entry, note: "close of the signal candle" },
    { label: "Stop", value: s.stop, note: `$${price(s.risk)} away, loses ${cash(1)}` },
    ...BTC_LADDER.map((l, i) => ({ label: `Target ${i + 1}`, value: s.tp[i], note: `close ${i === 2 ? "the last " : ""}${l.share}%, ${l.r}x the risk` })),
  ];
  return (
    <section className={`glass spotlight rounded-2xl p-5 ring-1 md:p-6 ${buy ? "ring-gain/40" : "ring-loss/40"}`} aria-label={`Open ${f.label} signal`}>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-2xl font-semibold"><span className={buy ? "text-gain" : "text-loss"}>{buy ? "Buy" : "Sell"}</span> Bitcoin, {f.label}</h3>
        <p className="text-sm text-muted">Given {ist(s.createdAt)} IST, closes within {f.life}</p>
      </div>
      <SignalLive s={{ ...s, targets: s.tp }} last={last} units={BTC_LOTS} />
      <LevelTiles levels={levels.map((l) => ({ ...l, value: price(l.value) }))} />
      <p className="mt-4 max-w-[75ch] text-sm"><span className="font-medium">Why:</span> {s.reasoning}</p>
      {mt5 && <Mt5Line r={mt5} stopNow={stopNow === null ? null : price(stopNow)} />}
    </section>
  );
}

function History({ closed, member, result }: { closed: BtcSignal[]; member: boolean; result: (s: BtcSignal) => Mt5Result | null }) {
  const scored = closed.filter((s) => s.pnlUsd !== null);
  const net = scored.reduce((a, s) => a + s.pnlUsd!, 0);
  const won = scored.filter((s) => s.pnlUsd! > 0).length;
  const rs = closed.flatMap((s) => (s.resultR === null ? [] : [s.resultR]));
  const avg = rs.length ? rs.reduce((a, r) => a + r, 0) / rs.length : null;
  return (
    <Panel title="Past signals" aside={<Link href="/btc-account" className="text-xs text-accent">Bitcoin account</Link>}>
      {closed.length === 0 ? (
        <Empty>No finished signals yet. When one closes, its levels, result and lesson appear here.</Empty>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Finished" value={closed.length} />
            <Stat label="Won" value={scored.length ? `${Math.round((won / scored.length) * 100)}%` : "–"} sub={`${won} of ${scored.length}`} />
            {!member && <Stat label="Paper profit" value={<span className={tone(net)}>{usd(net)}</span>} sub={`at ${BTC_LOTS} lot, after spread`} />}
            <Stat label="Average result" value={avg === null ? "–" : <span className={tone(avg)}>{`${avg >= 0 ? "+" : "−"}${Math.abs(avg).toFixed(2)}x`}</span>} sub="of the risk, before spread" />
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {closed.slice(0, 40).map((s) => (
              <li key={s.id}><PastSignal s={s} mt5={result(s)} member={member} /></li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** A member sees the result as a multiple of the risk; the dollars are the paper account's, which is the owner's only. */
function PastSignal({ s, mt5, member }: { s: BtcSignal; mt5: Mt5Result | null; member: boolean }) {
  const r = s.resultR === null ? undefined : rText(s.resultR);
  const levels: [string, number][] = [["Entry", s.entry], ["Stop", s.stop], ["Target 1", s.tp[0]], ["Target 2", s.tp[1]], ["Target 3", s.tp[2]]];
  return (
    <SignalRow
      side={s.side}
      title={<>at <span className="num">{price(s.entry)}</span><span className="text-muted"> {BTC_FRAME[s.timeframe].label}</span></>}
      detail={`${RESULT[s.outcome]}, ${ist(s.createdAt)} IST`}
      money={member ? (r ?? "–") : s.pnlUsd === null ? "–" : usd(s.pnlUsd)}
      moneyClass={tone(member ? s.resultR : s.pnlUsd)}
      sub={member ? undefined : r}
    >
      <dl className="grid grid-cols-3 gap-3 sm:grid-cols-5">
        {levels.map(([l, n]) => <Fact key={l} label={l} value={price(n)} />)}
      </dl>
      <p><span className="font-medium">Why:</span> {s.reasoning}</p>
      {s.lesson && <p><span className="font-medium">{s.pattern}:</span> {s.lesson}</p>}
      {mt5 && <p><span className="font-medium">MT5 demo:</span> {mt5.text}</p>}
      {s.outcomeAt && <p className="text-xs text-muted">Closed {ist(s.outcomeAt)} IST</p>}
    </SignalRow>
  );
}
