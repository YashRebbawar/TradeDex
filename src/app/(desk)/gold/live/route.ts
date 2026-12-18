import { goldLive } from "@/lib/gold-live";

export async function GET() {
  try {
    return Response.json(await goldLive(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "no quote" }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
