"use client";

import { IST, NY, formatIn, isTradingDay, marketClock, nyTimeToDate, zonedParts, closeMinutes } from "@/lib/market-clock";
import { useNow } from "./clock";

// The timeline shows 07:00 to 17:00 New York time: pre-market, the session, and the hour after.
const FROM = 7 * 60;
const TO = 17 * 60;
const OPEN = 9 * 60 + 30;

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const at = (m: number) => `${(100 * (Math.min(TO, Math.max(FROM, m)) - FROM)) / (TO - FROM)}%`;

function span(from: Date, to: Date): string {
  const min = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

/** The trading day the timeline shows: today until an hour after the close, then the next trading day. */
function dayShown(now: Date): { date: string; today: boolean } {
  const { date, minutes } = zonedParts(now);
  if (isTradingDay(date) && minutes < closeMinutes(date) + 60) return { date, today: true };
  return { date: zonedParts(marketClock(now).nextOpen).date, today: false };
}

type Rules = { entryStart: string; entryEnd: string; flatBy: string };

/** What matters right now, in one sentence, and the time in both cities. */
function headline(now: Date, rules: Rules) {
  const c = marketClock(now);
  const { minutes, date } = zonedParts(now);
  const close = closeMinutes(date);
  const ist = (m: number) => formatIn(nyTimeToDate(date, m), IST);
  if (!c.open) {
    const sameDay = zonedParts(c.nextOpen).date === date;
    return {
      title: sameDay ? `The bell rings at ${formatIn(c.nextOpen, IST)} IST` : `Next session ${formatIn(c.nextOpen, IST, true)} IST`,
      sub: `Opens in ${span(now, c.nextOpen)}${c.holiday ? ". Closed today for a holiday" : ""}`,
      tone: "text-ink",
    };
  }
  const es = minutesOf(rules.entryStart);
  const ee = minutesOf(rules.entryEnd);
  const fb = Math.min(minutesOf(rules.flatBy), close - 10);
  if (minutes < es) return { title: `Entry window opens at ${ist(es)} IST`, sub: `Watch the open; no entries for ${span(now, nyTimeToDate(date, es))}`, tone: "text-ink" };
  if (minutes < ee) return { title: `Entry window open until ${ist(ee)} IST`, sub: `${span(now, nyTimeToDate(date, ee))} left to enter a planned trade`, tone: "text-accent" };
  if (minutes < fb) return { title: `Manage open trades, flat by ${ist(fb)} IST`, sub: `No new entries today. ${span(now, nyTimeToDate(date, fb))} to flat-by`, tone: "text-ink" };
  return { title: "Past flat-by: close what is open", sub: `The market closes at ${ist(close)} IST`, tone: "text-warn" };
}

export function SessionHero({ entryStart, entryEnd, flatBy }: Rules) {
  const now = useNow(15_000);
  if (!now) return <div className="h-[220px]" aria-hidden />;
  const h = headline(now, { entryStart, entryEnd, flatBy });
  const c = marketClock(now);
  return (
    <section aria-labelledby="session-h" className="relative overflow-hidden rounded-[20px] border border-line bg-panel/80 px-5 pb-5 pt-5 md:px-7 md:pt-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <StatusPill open={c.open} />
          <h2 id="session-h" className={`mt-3 text-balance font-display text-[1.75rem] font-semibold leading-[1.1] md:text-[2.35rem] ${h.tone}`}>
            {h.title}
          </h2>
          <p className="mt-1.5 text-sm text-muted">{h.sub}</p>
        </div>
        <dl className="flex gap-6 text-right">
          <div>
            <dt className="text-xs text-muted">Your time</dt>
            <dd className="num font-display text-2xl font-semibold">{formatIn(now, IST)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">New York</dt>
            <dd className="num font-display text-2xl font-semibold text-muted">{formatIn(now, NY)}</dd>
          </div>
        </dl>
      </div>
      <Timeline now={now} rules={{ entryStart, entryEnd, flatBy }} />
    </section>
  );
}

function StatusPill({ open }: { open: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium ${
        open ? "border-gain/30 bg-gain/10 text-gain" : "border-line bg-panel-2 text-muted"
      }`}
    >
      <span className={`size-1.5 rounded-full ${open ? "bg-gain" : "bg-muted"}`} aria-hidden />
      {open ? "Market open" : "Market closed"}
    </span>
  );
}

function Timeline({ now, rules }: { now: Date; rules: Rules }) {
  const { date, today } = dayShown(now);
  const close = closeMinutes(date);
  const es = minutesOf(rules.entryStart);
  const ee = minutesOf(rules.entryEnd);
  const fb = Math.min(minutesOf(rules.flatBy), close - 10);
  const nowMin = today ? zonedParts(now).minutes : null;
  const hours = Array.from({ length: (TO - FROM) / 60 + 1 }, (_, i) => FROM + i * 60);
  const ist = (m: number) => formatIn(nyTimeToDate(date, m), IST);
  const nowShown = nowMin !== null && nowMin >= FROM && nowMin <= TO;

  return (
    <figure className="mt-7" aria-label={`Trading day ${date}: session ${ist(OPEN)} to ${ist(close)} IST, entry window ${ist(es)} to ${ist(ee)}, flat by ${ist(fb)}`}>
      {!today && <figcaption className="mb-2 text-xs text-muted">Next session, {formatIn(nyTimeToDate(date, OPEN), IST, true)} IST</figcaption>}
      <div className="relative h-16">
        {/* Labels above the bands */}
        <Marker left={at(OPEN)} label="Open" time={ist(OPEN)} />
        {close - fb < 60 ? (
          <Marker left={at(close)} label={`Flat by ${ist(fb)}, close`} time={ist(close)} tone="text-warn" align="end" />
        ) : (
          <>
            <Marker left={at(fb)} label="Flat by" time={ist(fb)} tone="text-warn" />
            <Marker left={at(close)} label="Close" time={ist(close)} align="end" />
          </>
        )}

        <div className="absolute inset-x-0 bottom-0 h-7 overflow-hidden rounded-lg bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(255_255_255/0.025)_6px_12px)] ring-1 ring-line ring-inset">
          {/* The regular session */}
          <div className="absolute inset-y-0 border-x border-accent/30 bg-panel-2" style={{ left: at(OPEN), right: `calc(100% - ${at(close)})` }} />
          {/* Your entry window */}
          <div
            className="absolute inset-y-1 rounded-md bg-accent/35 ring-1 ring-accent/60 ring-inset"
            style={{ left: at(es), right: `calc(100% - ${at(ee)})` }}
          >
            <span className="absolute inset-0 hidden items-center justify-center truncate px-1 text-[11px] font-medium text-ink sm:flex">Entry window</span>
          </div>
          {/* Flat-by to close: wind down */}
          <div className="absolute inset-y-0 bg-warn/15" style={{ left: at(fb), right: `calc(100% - ${at(close)})` }} />
          {/* Time already gone today */}
          {nowShown && <div className="absolute inset-y-0 left-0 bg-bg/45" style={{ width: at(nowMin) }} />}
        </div>

        {nowShown && (
          <div className="absolute bottom-0 top-3 -translate-x-1/2" style={{ left: at(nowMin) }} aria-hidden>
            <div className="mx-auto h-full w-px bg-accent" />
            <span className="now-dot absolute -top-1 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-accent" />
          </div>
        )}
      </div>

      <div className="relative mt-2 h-5 text-[11px] text-muted sm:h-8">
        {hours.map((m, i) => (
          <span
            key={m}
            className={`num absolute -translate-x-1/2 whitespace-nowrap text-center leading-tight ${i % 2 ? "hidden sm:block" : ""} ${i === 0 ? "translate-x-0 text-left" : ""} ${i === hours.length - 1 ? "-translate-x-full text-right" : ""}`}
            style={{ left: at(m) }}
          >
            <span className="block text-ink/80">{ist(m)}</span>
            <span className="hidden opacity-70 sm:block">{formatIn(nyTimeToDate(date, m), NY)} ET</span>
          </span>
        ))}
      </div>
      <p className="mt-1 flex items-center gap-2 text-[11px] text-muted sm:hidden">
        <span className="h-2 w-4 rounded-sm bg-accent/50 ring-1 ring-accent/60" aria-hidden /> Entry window {ist(es)}–{ist(ee)} IST
      </p>
    </figure>
  );
}

function Marker({ left, label, time, tone = "text-muted", align = "center" }: { left: string; label: string; time: string; tone?: string; align?: "center" | "end" }) {
  return (
    <span
      className={`absolute top-0 whitespace-nowrap text-[11px] leading-tight ${tone} ${align === "end" ? "-translate-x-full text-right" : "-translate-x-1/2 text-center"}`}
      style={{ left }}
    >
      {label} <span className="num text-ink/70">{time}</span>
    </span>
  );
}

/** One line for the top bar on every page: market state and both clocks. */
export function SessionStrip() {
  const now = useNow(15_000);
  if (!now) return <div className="h-7" aria-hidden />;
  const c = marketClock(now);
  return (
    <div className="flex items-center gap-3 text-xs">
      <span className={`inline-flex items-center gap-1.5 font-medium ${c.open ? "text-gain" : "text-muted"}`}>
        <span className={`size-1.5 rounded-full ${c.open ? "now-dot bg-gain" : "bg-muted"}`} aria-hidden />
        {c.open ? `Open, closes in ${span(now, c.nextClose)}` : `Closed, opens in ${span(now, c.nextOpen)}`}
      </span>
      <span className="hidden h-3 w-px bg-line sm:block" aria-hidden />
      <span className="num hidden sm:inline">
        <span className="text-muted">IST</span> {formatIn(now, IST)}
      </span>
      <span className="num hidden sm:inline">
        <span className="text-muted">NY</span> {formatIn(now, NY)}
      </span>
    </div>
  );
}
