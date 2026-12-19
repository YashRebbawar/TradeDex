import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { LoadingBlock, PageHeader } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { GoldPaper } from "@/components/gold-paper";
import { GoldMt5 } from "@/components/gold-mt5";
import { getGold, getMt5, getPaper } from "@/lib/data/gold";

export const metadata: Metadata = { title: "Gold account" };

export default function GoldAccountPage() {
  return (
    <>
      <PageHeader title="Gold account">
        <LiveRefresh tables={["gold_paper_trades", "gold_mt5_trades", "gold_state"]} />
      </PageHeader>
      <Suspense fallback={<LoadingBlock />}>
        <GoldAccount />
      </Suspense>
    </>
  );
}

async function GoldAccount() {
  await connection();
  const now = new Date();
  const [{ state, demo }, paper, mt5] = await Promise.all([getGold(now), getPaper(now), getMt5(now)]);
  return (
    <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
      {demo && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Demo data, made up. Trades and lessons here are samples.</p>}
      <p className="max-w-[75ch] text-sm text-muted">
        Every 5-minute gold signal is traded here on a simulated Exness Standard account: $100 to start, 0.01 lot ($1 a point), no commission, spread
        included. The paper account sends nothing to a broker. Each closed trade gets a lesson, rewritten by a Claude review every weekday morning at 07:12 IST, which may
        also add or remove one learned rule a week.
      </p>
      <GoldPaper paper={paper} price={state?.price ?? null} />
      <GoldMt5 mt5={mt5} now={now} />
    </div>
  );
}
