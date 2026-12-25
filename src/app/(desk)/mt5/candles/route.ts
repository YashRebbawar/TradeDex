import type { NextRequest } from "next/server";
import { signedInUserId } from "@/lib/data/desk";
import { mt5Candles } from "@/lib/mt5-bridge";
import { isChartFrame } from "@/lib/mt5-candles";

const NO_STORE = { headers: { "cache-control": "no-store" } };

/** The broker's candles for the chart: ?market=gold|btc&tf=5min|15min|1h|4h&count=1..1500 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const market = q.get("market");
  const tf = q.get("tf");
  const count = Number(q.get("count"));
  if ((market !== "gold" && market !== "btc") || !isChartFrame(tf) || !Number.isInteger(count) || count < 1 || count > 1500) {
    return Response.json({ error: "bad request" }, { status: 400, ...NO_STORE });
  }
  try {
    await signedInUserId();
  } catch {
    return Response.json({ error: "signed out" }, { status: 401, ...NO_STORE });
  }
  try {
    return Response.json(await mt5Candles(market, tf, count), NO_STORE);
  } catch {
    return Response.json({ error: "MT5 is not answering" }, { status: 502, ...NO_STORE });
  }
}
