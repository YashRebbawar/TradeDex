import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Empty, LoadingBlock, Meter, PageHeader, Panel } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { GoldCapForm } from "@/components/gold-cap";
import { GoldLivePrice } from "@/components/gold-live";
import { GoldFramesForm } from "@/components/gold-frames";
import { GOLD_FRAME, istMinutes, windowText, type GoldWindow } from "@/lib/gold-frames";
import { GOLD_FREE_DAILY, GOLD_LADDER, getGold, getMt5Trades, type GoldSignal, type GoldState, type Mt5Trade } from "@/lib/data/gold";
import { mt5Result } from "@/lib/gold-mt5";
import { IST, NY, nyClockTime } from "@/lib/market-clock";
import { listMacroEvents, getFeeds, type Feed } from "@/lib/data/calendars";
import { blockWindow, type MacroEvent } from "@/lib/calendar";

export const metadata: Metadata = { title: "Gold signals" };

const COST = 3; // spread and slippage in points, as the skill tells you to expect

const STATE: Record<NonNullable<GoldState["state"]>, { label: string; tone: string; dot: string }> = {
  signal: { label: "Signal", tone: "text-gain", dot: "bg-gain" },
  watching: { label: "Watching", tone: "text-warn", dot: "bg-warn" },
  neutral: { label: "Neutral", tone: "text-ink", dot: "bg-muted" },
  "no-trade": { label: "No trade", tone: "text-loss", dot: "bg-loss" },
  closed: { label: "Market closed", tone: "text-muted", dot: "bg-muted" },
};

const OUTCOME: Record<GoldSignal["outcome"], { label: string; tone: string }> = {
  open: { label: "Open", tone: "text-accent" },
  tp1: { label: "First target", tone: "text-gain" },
  tp2: { label: "Second target", tone: "text-gain" },
  tp3: { label: "Third target", tone: "text-gain" },
  stop: { label: "Stopped", tone: "text-loss" },
  expired: { label: "Expired", tone: "text-muted" },
};

/** Result in R; signals settled before the ladder have none stored, so use the old 1R/2R rule. */
const rOf = (s: GoldSignal): number | null =>
  s.resultR ?? ({ open: null, tp1: 1, tp2: 2, tp3: null, stop: -1, expired: 0 } as const)[s.outcome];
const fmtR = (r: number) => `${r > 0 ? "+" : ""}${Number(r.toFixed(2))}R`;

const p2 = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n.toFixed(2));
const istTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "–";
const istDay = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short" }).format(new Date(iso));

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
  const [{ state, signals, demo }, mt5, releases, feeds] = await Promise.all([
    getGold(now),
    getMt5Trades(now).catch(() => []),
    listMacroEvents(now).catch(() => null),
    getFeeds().catch(() => null),
  ]);
  const open = signals.filter((s) => s.outcome === "open");
  return (
    <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
      {demo && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Demo data, made up. Prices and signals here are samples.</p>}
      {!state || !state.readAt ? <NotStarted state={state} /> : <Now state={state} now={now} />}
      {open.map((s) => (
        <SignalCard key={s.id} s={s} mt5={mt5Result(s, mt5, now)} />
      ))}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_1fr] [&>*]:min-w-0">
        {state?.readAt ? <Gates state={state} /> : <span className="hidden lg:block" />}
        <Credits state={state} now={now} />
      </div>
      {state && <Timeframes state={state} now={now} />}
      <Releases events={releases} feed={feeds?.macro ?? null} now={now} />
      <History signals={signals} mt5={mt5} now={now} />
      <p className="text-xs text-muted">
        A signal is a fixed reading of the skill&apos;s rules, not a forecast. With a 5-point stop and about {COST} points of spread and slippage, most of the
        time the right answer is no trade. Signals stop around the releases listed above; paper trade until the history shows an edge.
      </p>
    </div>
  );
}

function NotStarted({ state }: { state: GoldState | null }) {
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

function Now({ state, now }: { state: GoldState; now: Date }) {
  const st = STATE[state.state ?? "neutral"];
  const ind = state.indicators;
  const age = state.readAt ? Math.round((now.getTime() - new Date(state.readAt).getTime()) / 60_000) : null;
  // The worker reads each candle a little after it closes, so the candle is the 5 minutes before the read, floored.
  const closeMs = state.readAt ? Math.floor((new Date(state.readAt).getTime() - 20_000) / 300_000) * 300_000 : 0;
  const candleStart = closeMs ? new Date(closeMs - 300_000).toISOString() : null;
  const candleEnd = closeMs ? new Date(closeMs).toISOString() : null;
  return (
    <section className="glass spotlight relative overflow-hidden rounded-[24px] p-5 md:p-7" aria-label="Gold now">
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-[radial-gradient(circle,rgba(246,196,83,0.28),transparent_65%)]" />
      <div className="relative grid gap-6 md:grid-cols-[1fr_auto]">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs">
            <span className={`size-2 rounded-full ${st.dot}`} aria-hidden />
            {st.label}
          </p>
          <p className="mt-4 font-display text-[2.6rem] font-semibold leading-none tracking-tight md:text-[3.4rem]">
            <span className="num">{p2(state.price)}</span>
            <span className="ml-2 align-middle text-base font-normal text-muted">XAU/USD</span>
          </p>
          <p className="mt-1 text-xs text-muted">
            Close of the {istTime(candleStart)}-{istTime(candleEnd)} IST 5-minute candle (Twelve Data spot). Charts tick live, so they differ by the
            move since; gold futures (GC1!, GOLD on some charts) sit about 20 above spot.
          </p>
          <GoldLivePrice close={state.price} />
          <p className={`mt-3 max-w-[62ch] text-sm ${st.tone}`}>{state.reason}</p>
          <p className="mt-2 text-xs text-muted">
            Read at {istTime(state.readAt)} IST{age !== null && age > 10 ? `, ${age} minutes ago` : ""}. {state.session && `${state.session} session. `}
            15-minute trend {state.trend15}.
          </p>
          {state.lastError && <p className="mt-2 text-xs text-loss">Last request failed: {state.lastError}</p>}
        </div>
        <Ladder price={state.price} support={state.support} resistance={state.resistance} />
      </div>
      <dl className="relative mt-6 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-5 text-sm sm:grid-cols-4">
        <Fig label="ATR 5m / 15m" value={`${p2(ind.atr5)} / ${p2(ind.atr15)}`} />
        <Fig label="RSI 5m / 15m" value={`${ind.rsi5?.toFixed(0) ?? "–"} / ${ind.rsi15?.toFixed(0) ?? "–"}`} />
        <Fig label="Stochastic K 5m" value={ind.stoch5?.toFixed(0) ?? "–"} />
        <Fig label="CCI 5m" value={ind.cci5?.toFixed(0) ?? "–"} />
      </dl>
    </section>
  );
}

function Fig({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num mt-0.5 font-medium">{value}</dd>
    </div>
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

function SignalCard({ s, mt5 }: { s: GoldSignal; mt5: ReturnType<typeof mt5Result> }) {
  const buy = s.side === "buy";
  const ladder = s.tp3 !== null;
  const pts = (r: number) => (r * s.risk).toFixed(1);
  const levels = [
    { label: "Entry", value: s.entry, note: "the close of the signal candle" },
    { label: "Stop", value: s.stop, note: `${s.risk.toFixed(1)} points, about ${(s.risk + COST).toFixed(1)} with costs` },
    ...(ladder
      ? [
          { label: "First target", value: s.tp1, note: `+${pts(1.5)}: close 40%, stop to entry` },
          { label: "Second target", value: s.tp2, note: `+${pts(2.5)}: close 30%, stop to the first target` },
          { label: "Third target", value: s.tp3, note: `+${pts(4)}: close the last 30%` },
        ]
      : [
          { label: "First target", value: s.tp1, note: `1R, nets about ${Math.max(s.risk - COST, 0).toFixed(1)}` },
          { label: "Second target", value: s.tp2, note: `2R, nets about ${(2 * s.risk - COST).toFixed(1)}` },
        ]),
  ];
  return (
    <section className={`glass spotlight rounded-2xl p-5 ring-1 ${buy ? "ring-gain/40" : "ring-loss/40"}`} aria-label="Open signal">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl font-semibold">
          <span className={buy ? "text-gain" : "text-loss"}>{buy ? "Buy" : "Sell"}</span> gold, {s.setup.toLowerCase()}
        </h2>
        <p className="text-sm text-muted">
          {GOLD_FRAME[s.timeframe].label} chart, {s.confidence.toLowerCase()} confidence, candle of {istTime(s.candleAt)} IST
        </p>
      </div>
      {mt5 && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-sm ${mt5.traded ? "bg-gain/10" : "bg-warn/10"}`}>
          <span className={`font-medium ${mt5.traded ? "text-gain" : "text-warn"}`}>{mt5.traded ? "Traded on MT5 demo" : "Not traded on MT5 demo"}:</span> {mt5.text}
        </p>
      )}
      <dl className={`mt-4 grid grid-cols-2 gap-3 ${ladder ? "md:grid-cols-5" : "md:grid-cols-4"}`}>
        {levels.map((l) => (
          <div key={l.label} className="rounded-xl bg-panel-2/60 px-3 py-2.5">
            <dt className="text-xs text-muted">{l.label}</dt>
            <dd className="num text-lg font-semibold">{p2(l.value)}</dd>
            <dd className="text-xs text-muted">{l.note}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 max-w-[75ch] text-sm">{s.reasoning}</p>
      <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
        {s.checklist.map((c) => (
          <li key={c.check} className="flex gap-2">
            <span className={c.ok ? "text-gain" : "text-loss"} aria-hidden>{c.ok ? "✓" : "✗"}</span>
            <span className={c.ok ? "" : "text-loss"}>{c.check}{c.ok ? "" : " (risk)"}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted">
        {ladder
          ? `Hit every target and the trade makes ${(GOLD_LADDER.reduce((a, l) => a + l.share * l.r, 0)).toFixed(2)}R before costs; a stop after the first target still keeps 0.6R. Anything left after ${GOLD_FRAME[s.timeframe].life} closes at the market. Stop for the session after two losses in a row.`
          : "Skill rules once in: move the stop to entry at +2.5 to +3 points; stop for the session after two losses in a row."}
      </p>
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
      <GoldFramesForm windows={state.windows} frames={state.frames} backtest={state.backtest} awake={awake} />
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

function Mt5Cell({ r }: { r: ReturnType<typeof mt5Result> }) {
  if (!r) return <td className="px-2 py-2 text-muted">–</td>;
  return (
    <td className="min-w-[200px] px-2 py-2 text-xs">
      {r.traded ? r.text : <><span className="font-medium text-warn">Not traded.</span> <span className="text-muted">{r.text}</span></>}
    </td>
  );
}

function History({ signals, mt5, now }: { signals: GoldSignal[]; mt5: Mt5Trade[]; now: Date }) {
  const settled = signals.filter((s) => s.outcome !== "open" && rOf(s) !== null);
  const wins = settled.filter((s) => (rOf(s) ?? 0) > 0).length;
  const net = settled.reduce((a, s) => a + (rOf(s) ?? 0) * s.risk - COST, 0);
  return (
    <Panel
      title="Signal history"
      aside={settled.length ? <span className="text-xs text-muted">{wins} of {settled.length} closed ahead; about <span className={`num ${net >= 0 ? "text-gain" : "text-loss"}`}>{net >= 0 ? "+" : ""}{net.toFixed(1)}</span> points after costs</span> : null}
    >
      {signals.length === 0 ? (
        <Empty>No signals yet. Most 5-minute closes end in no trade; when one matches, it appears here and on your phone if push is on in Alerts.</Empty>
      ) : (
        <div className="-mx-2 overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="px-2 py-2 font-normal">When (IST)</th>
                <th className="px-2 py-2 font-normal">Chart</th>
                <th className="px-2 py-2 font-normal">Signal</th>
                <th className="px-2 py-2 text-right font-normal">Entry</th>
                <th className="px-2 py-2 text-right font-normal">Stop</th>
                <th className="px-2 py-2 text-right font-normal">Targets</th>
                <th className="px-2 py-2 font-normal">Confidence</th>
                <th className="px-2 py-2 font-normal">Result</th>
                <th className="px-2 py-2 font-normal">MT5 demo</th>
              </tr>
            </thead>
            <tbody>
              {signals.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <td className="num px-2 py-2 text-muted">{istDay(s.candleAt)} {istTime(s.candleAt)}</td>
                  <td className="px-2 py-2 text-muted">{GOLD_FRAME[s.timeframe].label}</td>
                  <td className="px-2 py-2">
                    <span className={s.side === "buy" ? "text-gain" : "text-loss"}>{s.side === "buy" ? "Buy" : "Sell"}</span> {s.setup}
                  </td>
                  <td className="num px-2 py-2 text-right">{p2(s.entry)}</td>
                  <td className="num px-2 py-2 text-right">{p2(s.stop)}</td>
                  <td className="num px-2 py-2 text-right">{p2(s.tp1)} / {p2(s.tp2)}{s.tp3 !== null ? ` / ${p2(s.tp3)}` : ""}</td>
                  <td className="px-2 py-2">{s.confidence}</td>
                  <td className={`px-2 py-2 ${OUTCOME[s.outcome].tone}`}>
                    {OUTCOME[s.outcome].label}
                    {s.outcome !== "open" && rOf(s) !== null ? <span className="num text-muted">, {fmtR(rOf(s)!)}</span> : null}
                  </td>
                  <Mt5Cell r={mt5Result(s, mt5, now)} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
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
