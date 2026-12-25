import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Empty, LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { BtcFramesForm } from "@/components/btc-frames";
import { GoldMt5 } from "@/components/gold-mt5";
import { Mt5Chart } from "@/components/mt5-chart";
import { chartTrades } from "@/lib/mt5-trades";
import { Headline, SubHead, TradeRow, ist, tone, usd } from "@/components/gold-account-ui";
import { isMember } from "@/lib/access";
import { getBtc } from "@/lib/data/btc";
import { BTC_FRAME, btcByFrame, btcPatterns, type BtcSignal } from "@/lib/btc";

export const metadata: Metadata = { title: "Bitcoin account" };

const START = 100;

export default function BtcAccountPage() {
  return (
    <>
      <PageHeader title="Bitcoin account" about="What the desk did with the Bitcoin signals.">
        <LiveRefresh tables={["btc_state", "btc_signals", "btc_mt5_trades"]} />
      </PageHeader>
      <Suspense fallback={<LoadingBlock />}>
        <BtcAccount />
      </Suspense>
    </>
  );
}

async function BtcAccount() {
  await connection();
  const now = new Date();
  const [member, { state, signals, mt5, demo }] = await Promise.all([isMember(), getBtc(now)]);
  const closed = signals.filter((s) => s.outcome !== "open" && s.pnlUsd !== null);
  return (
    <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
      {demo && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">Demo data, made up. Trades and lessons here are samples.</p>}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <GoldMt5 mt5={mt5} now={now} market="btc" member={member} />
        <div className="grid gap-4 [&>*]:min-w-0">
          {state && (
            <Panel title="Which timeframes to trade">
              <BtcFramesForm on={state.tradeFrames} />
            </Panel>
          )}
          {!member && <Paper signals={signals} price={state?.price ?? null} />}
        </div>
      </div>
      <Mt5Chart market="btc" trades={chartTrades(mt5.trades)} />
      {/* The paper account and the lessons scored on it are the owner's only. */}
      {!member && (
        <Panel title="What the desk has learned">
          <Learned closed={closed} />
        </Panel>
      )}
      <Panel title="Safety limits">
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted">
          <li>Demo account only. The desk refuses any other.</li>
          <li>0.01 lot, one open trade per timeframe, and no trade that would risk more than 4% of the balance.</li>
          <li>Bitcoin stops for the day (IST) after 3 losses, and 5-minute trades stop after 2, so they cannot use up the day alone.</li>
          <li>Gold and Bitcoin both stop for the day when their trades together lose 6% of the account.</li>
          <li>No order when the spread is over 15% of the risk, or price has already run 30% of the risk past the entry.</li>
        </ul>
      </Panel>
    </div>
  );
}

function Paper({ signals, price }: { signals: BtcSignal[]; price: number | null }) {
  const closed = signals.filter((s) => s.pnlUsd !== null);
  const open = signals.filter((s) => s.outcome === "open");
  const pnl = closed.reduce((a, s) => a + s.pnlUsd!, 0);
  const won = closed.filter((s) => s.pnlUsd! > 0).length;
  return (
    <Panel title="Paper account" aside={<span className="text-xs text-muted">Simulated, every signal</span>}>
      <div className="grid gap-5">
        <Headline
          balance={`$${(START + pnl).toFixed(2)}`}
          sub={`started at $${START}`}
          figures={[
            { label: "Profit", value: usd(pnl), className: tone(pnl) },
            { label: "Win rate", value: closed.length ? `${Math.round((won / closed.length) * 100)}%` : "–" },
          ]}
        />
        {open.length > 0 && (
          <div>
            <SubHead>Open now</SubHead>
            <div className="divide-y divide-line">
              {open.map((s) => {
                const l = price === null ? null : ((price - s.entry) * (s.side === "buy" ? 1 : -1) - s.spread) * 0.01;
                return <TradeRow key={s.id} side={s.side} frame={s.timeframe} title={`at ${s.entry.toFixed(0)}`} detail={`${ist(s.createdAt)} IST`} money={l === null ? "–" : usd(l)} moneyClass={tone(l)} />;
              })}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

function Learned({ closed }: { closed: BtcSignal[] }) {
  if (!closed.length) return <Empty>Nothing learned yet. Lessons appear here after the first Bitcoin signal finishes.</Empty>;
  return (
    <div className="grid gap-6">
      <ul className="grid gap-2 sm:grid-cols-2">
        {btcPatterns(closed).map((p) => (
          <li key={p.title} className="flex items-center gap-3 rounded-xl bg-panel-2/60 p-3 text-sm">
            <span className="num w-9 shrink-0 text-center text-xl font-semibold">{p.n}×</span>
            <span className="min-w-0 flex-1 font-medium">{p.title}</span>
            <span className={`num shrink-0 font-medium ${tone(p.pnl)}`}>{usd(p.pnl)}</span>
          </li>
        ))}
      </ul>
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <div>
          <SubHead>By timeframe</SubHead>
          <ul className="divide-y divide-line text-sm">
            {btcByFrame(closed).filter((f) => f.n).map((f) => (
              <li key={f.timeframe} className="flex justify-between gap-3 py-2">
                <span>{BTC_FRAME[f.timeframe].label}</span>
                <span className="text-muted">{f.won} of {f.n} won</span>
                <span className={`num font-medium ${tone(f.pnl)}`}>{usd(f.pnl)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <SubHead>Latest lessons</SubHead>
          <ul className="divide-y divide-line text-sm">
            {closed.slice(0, 5).map((s) => (
              <li key={s.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0">{s.lesson}</span>
                <span className={`num shrink-0 font-medium ${tone(s.pnlUsd)}`}>{usd(s.pnlUsd!)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
