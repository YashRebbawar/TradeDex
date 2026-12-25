import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { GoldLearning, GoldPaper } from "@/components/gold-paper";
import { GoldMt5 } from "@/components/gold-mt5";
import { Mt5Chart } from "@/components/mt5-chart";
import { chartTrades } from "@/lib/mt5-trades";
import { isMember } from "@/lib/access";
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
  const [member, { state, demo }, paper, mt5] = await Promise.all([isMember(), getGold(now), getPaper(now), getMt5(now)]);
  return (
    <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
      {demo && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Demo data, made up. Trades and lessons here are samples.</p>}
      <p className="text-sm text-muted">Every gold signal, 5-minute, 15-minute and 1-hour, is traded {member ? "on your MT5 demo account while automatic trading is on" : "on both accounts below"}.</p>
      <div className={`grid grid-cols-1 items-start gap-4 [&>*]:min-w-0 ${member ? "" : "lg:grid-cols-2"}`}>
        <GoldMt5 mt5={mt5} now={now} member={member} />
        {!member && <GoldPaper paper={paper} price={state?.price ?? null} />}
      </div>
      <Mt5Chart market="gold" trades={chartTrades(mt5.trades)} />
      {!member && (
        <Panel title="What the desk has learned">
          <GoldLearning paper={paper} />
        </Panel>
      )}
      <Panel title="How it works">
        <div className="divide-y divide-line">
          {!member && <More title="The two accounts">
            <p>
              <b>MT5 demo</b> places real orders on your Exness demo account, with real prices and fills but demo money. Its balance and equity cover the whole
              account, including trades you place yourself in the Exness app; desk profit counts only the desk&apos;s own trades.
            </p>
            <p>
              <b>Paper</b> is simulated here and sends nothing to a broker: an Exness Standard account starting at $100, 0.01 lot ($1 a point), spread included, no
              commission.
            </p>
          </More>}
          <More title="Safety limits on the demo account">
            <p>
              0.01 lot, and one open trade per timeframe at most. No new gold trades after 3 losses in an IST day, and none in gold or Bitcoin once their trades together lose 6% of the account that day. No order when the spread is above $0.80, the signal is
              over 5 minutes old, or price has run 30% of the risk past the entry.
            </p>
            <p>Past the first target the stop moves to entry, past the second to the first target. A trade still open at its time limit is closed: 4 hours for 5-minute, 12 hours for 15-minute, 48 hours for 1-hour.</p>
          </More>
          {!member && <More title="How it learns">
            <p>Each closed paper trade gets a lesson, rewritten by a Claude review every weekday at 07:12 IST, which may also add or remove one learned rule a week. Demo trades follow the same signals, so they share these lessons.</p>
          </More>}
        </div>
      </Panel>
    </div>
  );
}

function More({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group py-1">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm font-medium">
        {title}
        <span className="text-muted transition-transform group-open:rotate-90" aria-hidden>
          ›
        </span>
      </summary>
      <div className="grid gap-2 pb-3 text-sm text-muted">{children}</div>
    </details>
  );
}
