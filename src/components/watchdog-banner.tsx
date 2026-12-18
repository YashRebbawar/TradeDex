import Link from "next/link";
import { connection } from "next/server";
import { openIncidents } from "@/lib/data/health";

/** On every page while the watchdog has an open problem. */
export async function WatchdogBanner() {
  await connection();
  const open = await openIncidents().catch(() => []);
  if (open.length === 0) return null;
  const critical = open.some((i) => i.severity === "critical");
  return (
    <div role="alert" className={`border-b px-4 py-2 text-sm ${critical ? "border-loss/60 bg-loss/15 text-loss" : "border-warn/40 bg-warn/10 text-warn"}`}>
      {open[0].message}
      {open.length > 1 && ` (+${open.length - 1} more)`}{" "}
      <Link href="/settings#health" className="underline">
        Health
      </Link>
    </div>
  );
}
