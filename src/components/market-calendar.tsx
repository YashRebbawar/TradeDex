"use client";

import { setMarketCalendar, type MarketCalendar } from "@/lib/market-clock";

/** Gives the browser's market clock the same holidays and early closes as the server. Renders nothing. */
export function MarketCalendarInit({ calendar }: { calendar: MarketCalendar }) {
  // A plain module setting, safe to repeat on every render; the clocks read it after their first tick.
  setMarketCalendar(calendar);
  return null;
}
