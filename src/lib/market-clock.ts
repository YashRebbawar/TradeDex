// NYSE session clock, in New York time with IST alongside.
//
// Holidays and early closes come from Alpaca's /v2/calendar when the server can read it
// (see lib/market/calendar.ts, which passes it to setMarketCalendar here and in the browser).
// The fixed lists below are the fallback for dates outside that calendar or with no network.

export const NY = "America/New_York";
export const IST = "Asia/Kolkata";

const HOLIDAYS = new Set([
  // 2026
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
  "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  // 2027
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
  "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);

/** Days the market closes at 13:00 New York time. */
const EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

/** Holidays and early closes for the dates `start`..`end`, from the broker's calendar. */
export type MarketCalendar = { start: string; end: string; holidays: string[]; earlyCloses: string[] };

let calendar: { start: string; end: string; holidays: Set<string>; earlyCloses: Set<string> } | null = null;

/** Uses the broker's calendar for the dates it covers. Pass null to go back to the fixed lists. */
export function setMarketCalendar(c: MarketCalendar | null): void {
  calendar = c && { start: c.start, end: c.end, holidays: new Set(c.holidays), earlyCloses: new Set(c.earlyCloses) };
}

const covered = (date: string) => calendar !== null && date >= calendar.start && date <= calendar.end;
const isHoliday = (date: string) => (covered(date) ? calendar!.holidays.has(date) : HOLIDAYS.has(date));
const isEarlyClose = (date: string) => (covered(date) ? calendar!.earlyCloses.has(date) : EARLY_CLOSES.has(date));

const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;
const EARLY_CLOSE_MIN = 13 * 60;

type Parts = { date: string; minutes: number; weekday: number };

/** Calendar date, minutes after midnight and weekday (0 = Sunday) in `timeZone`. */
const formatters = new Map<string, Intl.DateTimeFormat>();

export function zonedParts(at: Date, timeZone: string = NY): Parts {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    weekday,
  };
}

/** The UTC instant of a wall-clock time in New York. */
export function nyTimeToDate(date: string, minutes: number): Date {
  const [y, m, d] = date.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  let guess = wall + 5 * 3600_000;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(guess));
    const [gy, gm, gd] = p.date.split("-").map(Number);
    const seen = Date.UTC(gy, gm - 1, gd, Math.floor(p.minutes / 60), p.minutes % 60);
    guess += wall - seen;
  }
  return new Date(guess);
}

export function isTradingDay(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !isHoliday(date);
}

export function closeMinutes(date: string): number {
  return isEarlyClose(date) ? EARLY_CLOSE_MIN : CLOSE_MIN;
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export type MarketClock = {
  open: boolean;
  /** New York trading day of `now`. */
  nyDate: string;
  nextOpen: Date;
  /** Close of the current session if open, else of the next one. */
  nextClose: Date;
  earlyClose: boolean;
  holiday: boolean;
};

export function marketClock(now: Date): MarketClock {
  const { date, minutes } = zonedParts(now);
  const today = isTradingDay(date);
  const close = closeMinutes(date);
  const open = today && minutes >= OPEN_MIN && minutes < close;

  let nextDay = date;
  if (!today || minutes >= close) {
    nextDay = addDays(date, 1);
    while (!isTradingDay(nextDay)) nextDay = addDays(nextDay, 1);
  }
  // While open, the next open is the following trading day's.
  let openDay = nextDay;
  if (open) {
    openDay = addDays(date, 1);
    while (!isTradingDay(openDay)) openDay = addDays(openDay, 1);
  }

  return {
    open,
    nyDate: date,
    nextOpen: nyTimeToDate(openDay, OPEN_MIN),
    nextClose: nyTimeToDate(open ? date : nextDay, closeMinutes(open ? date : nextDay)),
    earlyClose: isEarlyClose(date),
    holiday: isHoliday(date),
  };
}

/** "HH:MM" New York time on the trading day of `now`, as an instant. */
export function nyClockTime(now: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  return nyTimeToDate(zonedParts(now).date, h * 60 + m);
}

export function formatIn(at: Date, timeZone: string, withDay = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(withDay ? { weekday: "short", day: "numeric", month: "short" } : {}),
  }).format(at);
}
