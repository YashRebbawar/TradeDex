import Link from "next/link";
import { connection } from "next/server";
import { getDesk } from "@/lib/data";

/** On every page while the desk is live, so real money is never a surprise. */
export async function LiveBanner() {
  await connection();
  const { settings } = await getDesk(new Date());
  if (settings.paper) return null;
  return (
    <div role="alert" className="border-b border-loss/60 bg-loss/15 px-4 py-2 text-sm font-semibold text-loss">
      LIVE: new tickets use real money.{" "}
      <Link href="/settings" className="font-normal underline">
        Back to paper in Settings
      </Link>
    </div>
  );
}
