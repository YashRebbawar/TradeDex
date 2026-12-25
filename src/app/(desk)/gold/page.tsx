import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { Empty, LoadingBlock, Meter, PageHeader, Panel, Stat } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { GoldCapForm } from "@/components/gold-cap";
import { CandleCountdown, LevelRange, LivePrice, MarketLiveProvider, SignalLive } from "@/components/market-live";
import { Checks, Fact, LevelTiles, Mt5Line, NewsPause, SignalRow } from "@/components/signal-bits";
import { TradingViewChart } from "@/components/tradingview-chart";
import { ist, tone, usd } from "@/components/gold-account-ui";
import { patternOf } from "@/lib/gold-lessons";
import { GoldFramesForm } from "@/components/gold-frames";
import { GOLD_FRAME, GOLD_TIMEFRAMES, inWindow, istMinutes, windowText, type GoldTimeframe, type GoldWindow } from "@/lib/gold-frames";
import { GOLD_FREE_DAILY, GOLD_LADDER, getGold, getMt5, getPaper, type GoldSignal, type GoldState, type Mt5Trade, type PaperTrade } from "@/lib/data/gold";
import { mt5Result } from "@/lib/gold-mt5";
import { IST, NY, nyClockTime } from "@/lib/market-clock";
import { listMacroEvents, getFeeds, type Feed } from "@/lib/data/calendars";
import { isMember } from "@/lib/access";
import { blockWindow, type MacroEvent } from "@/lib/calendar";

export const metadata: Metadata = { title: "Gold signals" };

const STATE: Record<NonNullable<GoldState["state"]>, { label: string; tone: string; dot: string }> = {
  signal: { label: "Signal", tone: "text-gain", dot: "bg-gain" },
  watching: { label: "Watching", tone: "text-warn", dot: "bg-warn" },
  neutral: { label: "Neutral", tone: "text-ink", dot: "bg-muted" },
  "no-trade": { label: "No trade", tone: "text-loss", dot: "bg-loss" },
  closed: { label: "Market closed", tone: "text-muted", dot: "bg-muted" },
};

const OUTCOME: Record<GoldSignal["outcome"], string> = {
  open: "Open", tp1: "Reached target 1", tp2: "Reached target 2", tp3: "Reached target 3", stop: "Hit the stop", expired: "Closed at the time limit",
};

/** Result in R; signals settled before the ladder have none stored, so use the old 1R/2R rule. */
const rOf = (s: GoldSignal): number | null =>
  s.resultR ?? ({ open: null, tp1: 1, tp2: 2, tp3: null, stop: -1, expired: 0 } as const)[s.outcome];
const rText = (r: number) => `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}x`;

const p2 = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n.toFixed(2));
const istTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "–";
const istDay = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short" }).format(new Date(iso));

const STALE_MS = 15 * 60_000;
const LOT_OUNCES = 1; // 0.01 lot of gold is one ounce, so each $1 move is $1
const FULL_CARDS = 2;

export default function GoldPage() {
  return (
    <>
      <PageHeader title="Gold signals">
        <LiveRefresh tables={["gold_state", "gold_signals", "gold_mt5_trades"]} />
      </PageHeader>
      <Suspense fallback={<LoadingBlock />}>
        <GoldContent />
      </Suspense>
    </>
  );
}

async function GoldContent() {
  await connection();
  const now = new Date();
  const [member, { state, signals, demo }, account, paper, releases, feeds] = await Promise.all([
    isMember(),
    getGold(now),
    getMt5(now).catch(() => null),
    getPaper(now).catch(() => null),
    listMacroEvents(now).catch(() => null),
    getFeeds().catch(() => null),
  ]);
  const mt5 = account?.trades ?? [];
  const open = signals.filter((s) => s.outcome === "open");
  const closed = signals.filter((s) => s.outcome !== "open");
  const lessons = new Map((paper?.trades ?? []).map((t) => [t.signalId, t]));
  const card = (s: GoldSignal) => <SignalCard key={s.id} s={s} mt5={mt5Result(s, mt5, now)} trade={mt5.find((t) => t.signalId === s.id && t.status === "open") ?? null} last={state?.price ?? null} />;
  return (
    <MarketLiveProvider url="/gold/live">
      <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
        {demo && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Demo data, made up. Prices and signals here are samples.</p>}
        {!state || !state.readAt ? <NotStarted state={state} member={member} /> : <Now state={state} open={open.length} events={releases} now={now} />}
        {open.slice(0, FULL_CARDS).map(card)}
        {open.length > FULL_CARDS && (
          <details className="group">
            <summary className="glass cursor-pointer list-none rounded-2xl px-5 py-4 text-sm text-accent">
              <span className="group-open:hidden">Show {open.length - FULL_CARDS} more open signals</span>
              <span className="hidden group-open:inline">Hide the other open signals</span>
            </summary>
            <div className="mt-4 grid gap-4">{open.slice(FULL_CARDS).map(card)}</div>
          </details>
        )}
        <TradingViewChart market="gold" />
        {state?.readAt && (
          <section aria-labelledby="waiting">
            <h2 id="waiting" className="section-label mb-3 mt-2">What the desk is waiting for</h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 [&>*]:min-w-0">
              {GOLD_TIMEFRAMES.map((tf) => <FrameCard key={tf} tf={tf} state={state} traded={account?.on ?? false} now={now} />)}
            </div>
          </section>
        )}
        <History closed={closed} mt5={mt5} lessons={lessons} now={now} member={member} />
        <div className={`grid grid-cols-1 gap-4 [&>*]:min-w-0 ${member ? "" : "lg:grid-cols-[1.2fr_1fr]"}`}>
          {state?.readAt ? <Gates state={state} /> : <span className="hidden lg:block" />}
          {!member && <Credits state={state} now={now} />}
        </div>
        {state && !member && <Timeframes state={state} now={now} />}
        <Releases events={releases} feed={feeds?.macro ?? null} now={now} />
        <p className="text-xs text-muted">
          The live price is OANDA&apos;s, from TradingView. Signals use Twelve Data candles and trades use your broker&apos;s price, so live results are estimates.
          Gold futures (GC1!, GOLD on some charts) sit about 20 above spot. A signal is a fixed reading of the skill&apos;s rules, not a forecast; most of the time
          the right answer is no trade.
        </p>
      </div>
    </MarketLiveProvider>
  );
}

function NotStarted({ state, member }: { state: GoldState | null; member: boolean }) {
  if (member) return <Panel title="Getting your signals ready"><p className="text-sm text-muted">The gold signals appear here within a few minutes.</p></Panel>;
  return (
    <Panel title="Not running yet">
      <div className="grid gap-3 text-sm">
        <p>The worker reads gold once it has your Twelve Data key. It never goes in the browser or the repository; it lives in the Sprite&apos;s secrets file, which only the worker reads.</p>
        <ol className="grid list-decimal gap-1.5 pl-5 text-muted">
          <li>Copy your key from twelvedata.com, under API Keys.</li>
          <li>Open the Sprite&apos;s address: while the key form is on, it shows the optional keys.</li>
          <li>Paste the key into &ldquo;Twelve Data API key&rdquo; and save. The worker restarts and reads gold from the next 5-minute close.</li>
        </ol>
        {state?.lastError && <p className="text-loss">Last error: {state.lastError}</p>}
      </div>
    </Panel>
  );
}

function Now({ state, open, events, now }: { state: GoldState; open: number; events: MacroEvent[] | null; now: Date }) {
  const ind = state.indicators;
  const stale = now.getTime() - new Date(state.readAt!).getTime() > STALE_MS;
  // An old reading must not look current: overnight, at weekends and on holidays the worker does not read gold.
  const st = stale ? { label: "Not reading now", tone: "text-muted", dot: "bg-muted" } : STATE[state.state ?? "neutral"];
  return (
    <section className="glass spotlight relative overflow-hidden rounded-[24px] p-5 md:p-7" aria-label="Gold now">
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-[radial-gradient(circle,rgba(246,196,83,0.28),transparent_65%)]" />
      <div className="relative grid gap-6 md:grid-cols-[1fr_auto]">
        <div className="min-w-0">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs">
            <span className={`size-2 rounded-full ${st.dot}`} aria-hidden />
            {st.label}
          </p>
          <LivePrice fallback={state.price} fallbackName="Last candle close" digits={2} />
          <p className={`mt-3 max-w-[62ch] text-sm ${st.tone}`}>
            {stale ? `The desk last read gold at ${ist(state.readAt!)} IST. It reads on weekdays while the market is open, in the hours shown under Timeframes.` : state.reason}
          </p>
          {state.lastError && <p className="mt-2 text-xs text-loss">Last request failed: {state.lastError}</p>}
        </div>
        <Ladder price={state.price} support={state.support} resistance={state.resistance} />
      </div>
      <dl className="relative mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-5 text-sm md:grid-cols-4">
        <Fact label="Open signals" value={open === 0 ? "None" : String(open)} />
        <Fact label="Last candle close" value={p2(state.price)} note={`read ${ist(state.readAt!)} IST`} warn={stale} />
        <Fact label="Session" value={(!stale && state.session) || "–"} note={`15-minute trend ${state.trend15}`} />
        <NewsPause events={events} now={now} />
        <Fact label="Candle size (ATR) 5m / 15m" value={`${p2(ind.atr5)} / ${p2(ind.atr15)}`} />
        <Fact label="RSI 5m / 15m" value={`${ind.rsi5?.toFixed(0) ?? "–"} / ${ind.rsi15?.toFixed(0) ?? "–"}`} />
        <Fact label="Stochastic K 5m" value={ind.stoch5?.toFixed(0) ?? "–"} />
        <Fact label="CCI 5m" value={ind.cci5?.toFixed(0) ?? "–"} />
      </dl>
    </section>
  );
}

function FrameCard({ tf, state, traded, now }: { tf: GoldTimeframe; state: GoldState; traded: boolean; now: Date }) {
  const f = GOLD_FRAME[tf];
  const v = state.frames[tf];
  const w = state.windows[tf];
  const active = inWindow(now, w);
  const [riskFrom, riskTo] = f.risk.split(" to ").map(Number);
  // Frames saved before the levels were added: the 5-minute ones are also in the main reading.
  const low = v?.support ?? (tf === "5min" ? state.support : null);
  const high = v?.resistance ?? (tf === "5min" ? state.resistance : null);
  const atr = v?.atr ?? (tf === "5min" ? state.indicators.atr5 : null);
  const watch = v?.trend === "up" ? "low" : v?.trend === "down" ? "high" : null;
  return (
    <section className={`glass flex flex-col rounded-2xl p-5 ${v?.state === "signal" && active ? "ring-1 ring-accent/50" : ""}`} aria-label={`${f.label} reading`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-semibold">{f.label}</h3>
          <p className="text-xs text-muted">Candle closes in <CandleCountdown minutes={f.minutes} /></p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs ${active && traded ? "bg-gain/12 text-gain" : "bg-panel-2 text-muted"}`}>
          {!w.on ? "Off" : !active ? "Outside your hours" : traded ? "Traded on MT5" : "Signal only"}
        </span>
      </div>
      {!v ? (
        <p className="text-sm text-muted">Read when its next candle closes.</p>
      ) : (
        <div className="grid gap-4">
          {low != null && high != null && (
            <LevelRange
              low={low} high={high} lowName="Support" highName="Resistance" watch={watch} last={v.price} digits={2} buyLow
              none="No clear trend, so only a stop-hunt reversal can give a signal." past="Price has gone past the level. The desk looks for a candle that turns back."
            />
          )}
          <Checks
            items={[
              { ok: watch !== null, text: `${f.filter} trend: ${v.trend}${watch === "low" ? ", looking for buys" : watch === "high" ? ", looking for sells" : ""}` },
              ...(atr != null ? [{ ok: atr <= f.atrMax, text: `Candle size ${atr.toFixed(1)}, limit ${f.atrMax}` }] : []),
              { ok: v.state === "signal", text: v.state === "signal" ? "Turning candle at the level" : "No turning candle at the level yet" },
            ]}
          />
          <p className="text-sm text-muted">{v.reason[0]?.toUpperCase()}{v.reason.slice(1)}. <span className="text-xs">Read {ist(v.at)} IST.</span></p>
          <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm">
            <Fact label="Risk at 0.01 lot" value={`$${riskFrom} to $${riskTo}`} />
            <Fact label="Target 1 pays" value={`$${(riskFrom * 1.5).toFixed(1)} to $${(riskTo * 1.5).toFixed(1)}`} note="if all closed there" />
          </dl>
        </div>
      )}
    </section>
  );
}

/** Resistance above, support below, the price between them at its real distance. */
function Ladder({ price, support, resistance }: { price: number | null; support: number | null; resistance: number | null }) {
  if (price === null || (support === null && resistance === null)) return null;
  const top = resistance ?? price + 5;
  const bottom = support ?? price - 5;
  const span = Math.max(top - bottom, 0.01);
  const at = Math.min(1, Math.max(0, (top - price) / span));
  return (
    <div className="flex h-44 w-48 items-stretch gap-3 self-center" role="img" aria-label={`Price ${p2(price)}, resistance ${p2(resistance)}, support ${p2(support)}`}>
      <div className="relative w-2 rounded-full bg-gradient-to-b from-loss/60 via-panel-2 to-gain/60">
        <span className="absolute left-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-warn shadow-[0_0_14px_rgba(246,196,83,0.8)] ring-2 ring-bg" style={{ top: `${at * 100}%` }} />
      </div>
      <div className="relative flex-1 text-xs">
        <span className="absolute top-0 -translate-y-1/2">
          <span className="text-muted">Resistance </span>
          <span className="num">{p2(resistance)}</span>
        </span>
        <span className="absolute -translate-y-1/2 font-medium text-warn" style={{ top: `${at * 100}%` }}>
          <span className="num">{p2(price)}</span>
        </span>
        <span className="absolute bottom-0 translate-y-1/2">
          <span className="text-muted">Support </span>
          <span className="num">{p2(support)}</span>
        </span>
      </div>
    </div>
  );
}

function SignalCard({ s, mt5, trade, last }: { s: GoldSignal; mt5: ReturnType<typeof mt5Result>; trade: Mt5Trade | null; last: number | null }) {
  const buy = s.side === "buy";
  const f = GOLD_FRAME[s.timeframe];
  const targets = s.tp3 === null ? [s.tp1, s.tp2] : [s.tp1, s.tp2, s.tp3];
  const levels = [
    { label: "Entry", value: p2(s.entry), note: "close of the signal candle" },
    { label: "Stop", value: p2(s.stop), note: `$${s.risk.toFixed(2)} away, loses $${(s.risk * LOT_OUNCES).toFixed(2)}` },
    ...targets.map((t, i) => ({
      label: `Target ${i + 1}`,
      value: p2(t),
      note: s.tp3 === null ? `${i + 1}x the risk` : `close ${i === 2 ? "the last " : ""}${GOLD_LADDER[i].share * 100}%, ${GOLD_LADDER[i].r}x the risk`,
    })),
  ];
  return (
    <section className={`glass spotlight rounded-2xl p-5 ring-1 md:p-6 ${buy ? "ring-gain/40" : "ring-loss/40"}`} aria-label={`Open ${f.label} signal`}>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl font-semibold"><span className={buy ? "text-gain" : "text-loss"}>{buy ? "Buy" : "Sell"}</span> gold, {f.label}</h2>
        <p className="text-sm text-muted">{s.setup}, {s.confidence.toLowerCase()} confidence. Candle of {ist(s.candleAt)} IST, closes within {f.life}</p>
      </div>
      <SignalLive s={{ ...s, targets, spread: trade?.spread ?? 0 }} last={last} units={LOT_OUNCES} digits={1} />
      <LevelTiles levels={levels} />
      <p className="mt-4 max-w-[75ch] text-sm"><span className="font-medium">Why:</span> {s.reasoning}</p>
      {mt5 && <Mt5Line r={mt5} stopNow={trade?.sl == null ? null : p2(trade.sl)} />}
      <div className="mt-4"><Checks items={s.checklist.map((c) => ({ ok: c.ok, text: c.check }))} /></div>
      <p className="mt-4 text-xs text-muted">Amounts are for 0.01 lot{trade?.spread != null ? ", after your broker's spread" : ", before the spread"}. After target 1 the stop moves to entry.</p>
    </section>
  );
}

const hhmm = (d: Date) => {
  const m = istMinutes(d);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

function Timeframes({ state, now }: { state: GoldState; now: Date }) {
  // The worker runs 04:00-20:30 New York on weekdays; in IST that moves with US daylight saving.
  const awake: GoldWindow = { on: true, from: hhmm(nyClockTime(now, "04:00")), to: hhmm(nyClockTime(now, "20:30")) };
  return (
    <Panel
      title="Timeframes and hours"
      aside={<span className="text-xs text-muted">The worker reads gold {windowText(awake)} on weekdays</span>}
    >
      <p className="mb-4 max-w-[75ch] text-sm text-muted">
        Choose which charts send signals and when, in IST. The same rules run on each chart with its own stop size and trend filter; the 15-minute
        and 1-hour charts come from the same Twelve Data request, so they use no extra credits. Signals outside your hours are still read and shown
        here, but not saved or pushed.
      </p>
      <GoldFramesForm windows={state.windows} backtest={state.backtest} awake={awake} />
    </Panel>
  );
}

function Gates({ state }: { state: GoldState }) {
  return (
    <Panel title="No-trade gates">
      <ul className="grid gap-2 text-sm">
        {state.gates.map((g) => (
          <li key={g.name} className="flex items-start gap-2">
            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${g.ok ? "bg-gain" : g.hard ? "bg-loss" : "bg-warn"}`} aria-hidden />
            <span>
              {g.name}
              {!g.hard && <span className="text-muted"> (warning only)</span>}
              <span className="block text-xs text-muted">{g.ok ? "Passes" : "Fails"}: {g.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Credits({ state, now }: { state: GoldState | null; now: Date }) {
  const today = now.toISOString().slice(0, 10);
  const used = state && state.creditsDay === today ? state.creditsUsed : 0;
  const cap = state?.creditsCap ?? 500;
  const reset = new Date(`${today}T00:00:00Z`);
  reset.setUTCDate(reset.getUTCDate() + 1);
  const pace =
    state?.exhaustedUntil || state?.pace === 0
      ? "Paused until the reset."
      : state?.pace === 2
        ? "Half pace: the rest of the day would not fit in the cap, so 5-minute candles are read every 10 minutes."
        : "Full pace: 5-minute candles after each close, 15-minute after each quarter hour (16 credits an hour at most).";
  return (
    <Panel title="Twelve Data credits">
      <div className="grid gap-4 text-sm">
        <Meter used={used} limit={cap} label="Used by the worker today" format={(n) => n.toFixed(0)} />
        <p className="text-muted">
          {pace} The count resets at {istTime(reset.toISOString())} IST (00:00 UTC). The free plan gives {GOLD_FREE_DAILY} a day and 8 a minute; the worker
          uses at most 2 a minute and about 250 on a full weekday, so {Math.max(GOLD_FREE_DAILY - cap, 0)} stay free for using the skill by hand.
        </p>
        <GoldCapForm cap={cap} />
        <p className="text-xs text-muted">The worker keeps its own count; your Twelve Data dashboard is the final word. Set the cap to 0 to stop gold reads.</p>
      </div>
    </Panel>
  );
}

function History({ closed, mt5, lessons, now, member }: { closed: GoldSignal[]; mt5: Mt5Trade[]; lessons: Map<string | undefined, PaperTrade>; now: Date; member: boolean }) {
  const rs = closed.flatMap((s) => rOf(s) ?? []);
  const wins = rs.filter((r) => r > 0).length;
  const avg = rs.length ? rs.reduce((a, r) => a + r, 0) / rs.length : null;
  const paid = closed.flatMap((s) => lessons.get(s.id)?.pnlUsd ?? []);
  const net = paid.reduce((a, x) => a + x, 0);
  const row = (s: GoldSignal) => <li key={s.id}><PastSignal s={s} mt5={mt5Result(s, mt5, now)} paper={lessons.get(s.id)} /></li>;
  return (
    <Panel title="Past signals" aside={<Link href="/gold-account" className="text-xs text-accent">Gold account</Link>}>
      {closed.length === 0 ? (
        <Empty>No finished signals yet. When one closes, its levels, result and lesson appear here.</Empty>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Finished" value={closed.length} />
            <Stat label="Won" value={rs.length ? `${Math.round((wins / rs.length) * 100)}%` : "–"} sub={`${wins} of ${rs.length}`} />
            {!member && <Stat label="Paper profit" value={paid.length ? <span className={tone(net)}>{usd(net)}</span> : "–"} sub={`${paid.length} paper trades, after spread`} />}
            <Stat label="Average result" value={avg === null ? "–" : <span className={tone(avg)}>{rText(avg)}</span>} sub="of the risk, before spread" />
          </div>
          <ul className="divide-y divide-line border-t border-line">{closed.slice(0, 15).map(row)}</ul>
          {closed.length > 15 && (
            <details className="group/more border-t border-line">
              <summary className="cursor-pointer list-none py-3 text-sm text-accent">
                <span className="group-open/more:hidden">Show {closed.length - 15} older signals</span>
                <span className="hidden group-open/more:inline">Hide older signals</span>
              </summary>
              <ul className="divide-y divide-line">{closed.slice(15).map(row)}</ul>
            </details>
          )}
        </>
      )}
    </Panel>
  );
}

function PastSignal({ s, mt5, paper }: { s: GoldSignal; mt5: ReturnType<typeof mt5Result>; paper: PaperTrade | undefined }) {
  const r = rOf(s);
  const pnl = paper?.pnlUsd ?? null;
  const levels: [string, number][] = [["Entry", s.entry], ["Stop", s.stop], ["Target 1", s.tp1], ["Target 2", s.tp2], ...(s.tp3 === null ? [] : [["Target 3", s.tp3] as [string, number]])];
  const lesson = paper?.status === "closed" ? patternOf(paper) : null;
  return (
    <SignalRow
      side={s.side}
      title={<>at <span className="num">{p2(s.entry)}</span><span className="text-muted"> {GOLD_FRAME[s.timeframe].label}, {s.setup.toLowerCase()}</span></>}
      detail={`${OUTCOME[s.outcome]}, ${ist(s.candleAt)} IST`}
      money={pnl !== null ? usd(pnl) : r === null ? "–" : rText(r)}
      moneyClass={tone(pnl ?? r)}
      sub={pnl !== null && r !== null ? `${rText(r)} risk` : undefined}
    >
      <dl className="grid grid-cols-3 gap-3 sm:grid-cols-5">
        {levels.map(([l, n]) => <Fact key={l} label={l} value={p2(n)} />)}
      </dl>
      <p><span className="font-medium">Why:</span> {s.reasoning}</p>
      {lesson && <p><span className="font-medium">{lesson.title}:</span> {(paper!.lessonBy === "claude" && paper!.learned) || lesson.meaning}</p>}
      {mt5 && <p><span className="font-medium">{mt5.traded ? "MT5 demo" : "Not traded on MT5 demo"}:</span> {mt5.text}</p>}
      <p className="text-xs text-muted">{s.confidence} confidence{s.outcomeAt ? `. Closed ${ist(s.outcomeAt)} IST` : ""}</p>
    </SignalRow>
  );
}

const etTime = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: NY, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const istDate = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));

function Releases({ events, feed, now }: { events: MacroEvent[] | null; feed: Feed | null; now: Date }) {
  const shown = (events ?? []).filter((e) => e.top || e.kind === "policy_rate" || e.timeKnown);
  const days = [...new Set(shown.map((e) => istDate(e.at)))];
  const updated = feed?.fetchedAt ? `updated ${istDay(feed.fetchedAt)} ${istTime(feed.fetchedAt)} IST` : "not fetched yet";
  return (
    <Panel
      title="US releases this week"
      aside={<span className="text-xs text-muted">Official schedules via FXMacroData, {updated}</span>}
    >
      {events === null ? (
        <Empty>The release calendar could not be loaded. Signals fall back to the fixed 08:25-08:45 New York window.</Empty>
      ) : shown.length === 0 ? (
        <Empty>
          {feed?.fetchedAt
            ? "No high-impact US release in the next 7 days."
            : "The worker fetches the calendar on its first run on a weekday. Until then, signals use the fixed 08:25-08:45 New York window."}
        </Empty>
      ) : (
        <div className="grid gap-4">
          {days.map((d) => (
            <div key={d}>
              <h3 className="mb-1 text-xs font-medium text-muted">{d}</h3>
              <ul className="divide-y divide-line">
                {shown.filter((e) => istDate(e.at) === d).map((e) => {
                  const [before, after] = blockWindow(e);
                  const t = new Date(e.at).getTime();
                  const from = new Date(t - before * 60_000).toISOString();
                  const to = new Date(t + after * 60_000).toISOString();
                  const live = e.timeKnown && now.getTime() >= t - before * 60_000 && now.getTime() < t + after * 60_000;
                  const past = e.timeKnown && now.getTime() >= t + after * 60_000;
                  return (
                    <li key={e.key} className={`grid gap-1 py-2 text-sm sm:grid-cols-[7.5rem_1fr_auto] sm:items-baseline sm:gap-4 ${past ? "opacity-55" : ""}`}>
                      <span className="num">
                        {e.timeKnown ? (
                          <>
                            {istTime(e.at)} <span className="text-muted">IST</span>
                            <span className="block text-xs text-muted">{etTime(e.at)} ET</span>
                          </>
                        ) : (
                          <span className="text-muted">time not set</span>
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className={e.kind === "policy_rate" ? "font-semibold" : ""}>{e.name}</span>
                        {e.top && <span className="ml-2 rounded-full bg-loss/12 px-2 py-0.5 text-[11px] text-loss">top</span>}
                        <span className="block truncate text-xs text-muted">{e.source}</span>
                      </span>
                      <span className={`text-xs ${live ? "font-semibold text-loss" : "text-muted"}`}>
                        {e.timeKnown
                          ? `${live ? "Blocking now: " : "No entries "}${istTime(from)}-${istTime(to)} IST`
                          : e.top
                            ? "08:25-08:45 ET blocked that day"
                            : "not blocked"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
      {feed?.lastError && <p className="mt-3 text-xs text-warn">Last fetch failed: {feed.lastError}</p>}
    </Panel>
  );
}
