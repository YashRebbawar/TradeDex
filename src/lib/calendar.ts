// Display helpers for the calendars the worker fetches (earnings dates and top US releases).

const DAY = 86_400_000;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

/** "Earnings today", "Earnings tomorrow", "Earnings Mon 19 Jan" for the next 7 days; null otherwise or when past. */
export function earningsLabel(day: string | null | undefined, today: string): string | null {
  if (!day) return null;
  const d = daysBetween(today, day);
  if (d < 0 || d > 7) return null;
  if (d === 0) return "Earnings today";
  if (d === 1) return "Earnings tomorrow";
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T00:00:00Z`));
  return `Earnings ${when}`;
}

/** The earliest of the dates on or after today. */
export function nextDate(today: string, ...days: (string | null | undefined)[]): string | null {
  const ok = days.filter((d): d is string => !!d && d >= today).sort();
  return ok[0] ?? null;
}

export type MacroEvent = { key: string; at: string; timeKnown: boolean; name: string; kind: string; top: boolean; source: string };

/** Minutes blocked before and after a release; must match RATE_DECISION, TOP and OTHER in the worker. */
export function blockWindow(e: Pick<MacroEvent, "kind" | "top">): [number, number] {
  return e.kind === "policy_rate" ? [30, 60] : e.top ? [15, 15] : [5, 15];
}
