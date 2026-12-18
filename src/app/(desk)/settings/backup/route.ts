import { getDesk, isDemo } from "@/lib/data";
import { NotSignedIn } from "@/lib/data/desk";
import { backupNow } from "@/lib/data/health";

/** Downloads everything the desk holds for you as one JSON file. Read only; no keys are in it. */
export async function GET() {
  try {
    const doc = isDemo()
      ? { format: "day-trading-desk-backup", version: 1, demo: true, at: new Date().toISOString(), tables: { trades: (await getDesk(new Date())).trades } }
      : await backupNow();
    const day = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(doc, null, 1), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="desk-backup-${day}.json"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    const status = e instanceof NotSignedIn ? 401 : 500;
    return new Response(e instanceof Error ? e.message : "Backup failed.", { status, headers: { "cache-control": "no-store" } });
  }
}
