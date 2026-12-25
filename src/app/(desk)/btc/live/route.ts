import { btcLive } from "@/lib/btc-live";

export async function GET() {
  try {
    return Response.json(await btcLive(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "no price" }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
