import { connection } from "next/server";
import { loadMarketCalendar } from "@/lib/market/calendar";
import { MarketCalendarInit } from "./market-calendar";

/** Reads Alpaca's market calendar on the server (cached) and passes it to the browser. */
export async function CalendarSync() {
  await connection();
  const calendar = await loadMarketCalendar();
  return calendar ? <MarketCalendarInit calendar={calendar} /> : null;
}
