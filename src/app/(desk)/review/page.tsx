import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getDesk } from "@/lib/data";
import { deskGate, equityCurve, liveGate, maxDrawdown, ruleBreaks, statsBySetup, summarize } from "@/lib/review";
import { pct, rMultiple, tone, usd } from "@/lib/format";
import { Empty, LoadingBlock, PageHeader, Panel, Stat } from "@/components/ui";
import { RChart } from "@/components/r-chart";
import { ScanGatePanel } from "@/components/scan-gate";
import { isDemo } from "@/lib/data";
import { listScanRuns } from "@/lib/data/scan";
import { tradingDaysBack } from "@/lib/data/demo";
import { zonedParts } from "@/lib/market-clock";

export const metadata: Metadata = { title: "Review" };

export default function ReviewPage() {
  return (
    <>
      <PageHeader title="Review" />
      <Suspense fallback={<LoadingBlock />}>
        <Review />
      </Suspense>
    </>
  );
}

async function Review() {
  await connection();
  const now = new Date();
  const [desk, runs] = await Promise.all([getDesk(now), listScanRuns(now, tradingDaysBack(zonedParts(now).date, 6))]);
  const all = summarize("All setups", desk.trades);
  const rows = statsBySetup(desk.trades);
  const curve = equityCurve(desk.trades);
  const dd = maxDrawdown(curve);
  const breaks = ruleBreaks(desk.trades);
  const gate = liveGate(desk.trades);
  const desk2 = deskGate(desk.trades);
  const unmeasured = all.trades - all.measured;

  return (
    <div className="grid gap-4">
      <Panel>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Stat label="Closed trades" value={all.trades} />
          <Stat label="Win rate" value={pct(all.winRate)} />
          <Stat label="Average" value={<span className={tone(all.avgR)}>{rMultiple(all.avgR)}</span>} />
          <Stat label="Total" value={<span className={tone(all.totalR)}>{rMultiple(all.totalR)}</span>} sub={usd(all.totalUsd, true)} />
          <Stat label="Max drawdown" value={<span className={tone(dd)}>{rMultiple(dd)}</span>} />
        </div>
        {unmeasured > 0 && (
          <p className="mt-3 text-xs text-warn">
            {unmeasured} closed {unmeasured === 1 ? "trade has" : "trades have"} no stop, so no result in R: counted in dollars and
            win rate only.
          </p>
        )}
      </Panel>

      <Panel title="By setup">
        {rows.length === 0 ? (
          <Empty>No closed trades yet.</Empty>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="num w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-2 font-medium">Setup</th>
                  <th className="py-2 text-right font-medium">Trades</th>
                  <th className="py-2 text-right font-medium">Win rate</th>
                  <th className="py-2 text-right font-medium">Avg R</th>
                  <th className="py-2 text-right font-medium">Total R</th>
                  <th className="py-2 text-right font-medium">Best</th>
                  <th className="py-2 text-right font-medium">Worst</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.setup}>
                    <td className="py-2">{r.setup}</td>
                    <td className="py-2 text-right">{r.trades}</td>
                    <td className="py-2 text-right">{pct(r.winRate)}</td>
                    <td className={`py-2 text-right ${tone(r.avgR)}`}>{rMultiple(r.avgR)}</td>
                    <td className={`py-2 text-right ${tone(r.totalR)}`}>{rMultiple(r.totalR)}</td>
                    <td className="py-2 text-right">{rMultiple(r.bestR)}</td>
                    <td className="py-2 text-right">{rMultiple(r.worstR)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">A few trades per setup say little; judge a setup after 20 or more.</p>
          </div>
        )}
      </Panel>

      <Panel title="Equity curve in R">
        {curve.length === 0 ? (
          <Empty>The curve starts with the first closed trade that had a stop.</Empty>
        ) : (
          <>
            <RChart
              kind="line"
              title={`Cumulative result in R over ${curve.length} trades, ending at ${rMultiple(curve.at(-1)!.cumR)}`}
              points={curve.map((p) => ({
                label: p.at.slice(0, 10),
                value: p.cumR,
                detail: `${p.at.slice(0, 10)} · ${p.symbol} ${rMultiple(p.r)}`,
              }))}
            />
            <h3 className="mb-1 mt-4 text-xs font-medium uppercase tracking-wide text-muted">Drawdown from the peak</h3>
            <RChart
              kind="area"
              title={`Drawdown from the running peak, deepest ${rMultiple(dd)}`}
              points={curve.map((p) => ({ label: p.at.slice(0, 10), value: p.drawdownR, detail: `${p.at.slice(0, 10)} · ${p.symbol}` }))}
            />
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-xs text-muted">Table view</summary>
              <table className="num mt-2 w-full text-xs">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="py-1 font-medium">Exit</th>
                    <th className="py-1 font-medium">Symbol</th>
                    <th className="py-1 text-right font-medium">Trade</th>
                    <th className="py-1 text-right font-medium">Cumulative</th>
                    <th className="py-1 text-right font-medium">Drawdown</th>
                  </tr>
                </thead>
                <tbody>
                  {curve.map((p) => (
                    <tr key={p.at + p.symbol}>
                      <td className="py-0.5">{p.at.slice(0, 10)}</td>
                      <td>{p.symbol}</td>
                      <td className="text-right">{rMultiple(p.r)}</td>
                      <td className="text-right">{rMultiple(p.cumR)}</td>
                      <td className="text-right">{rMultiple(p.drawdownR)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        )}
      </Panel>

      <Panel title={`Rule breaks (${breaks.length})`}>
        {breaks.length === 0 ? (
          <Empty>No rule breaks recorded.</Empty>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {breaks.map(({ trade: t, reasons }) => (
              <li key={t.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  <span className="num text-muted">{t.date}</span> <span className="font-semibold">{t.symbol}</span>{" "}
                  <span className="text-loss">{reasons.join(" · ")}</span>
                </span>
                <span className={`num ${tone(t.resultUsd)}`}>{t.resultR !== null ? rMultiple(t.resultR) : usd(t.resultUsd, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Gate to Phase 3">
        <p className="text-sm">
          <span className="num font-semibold">{desk2.trades}</span> of 10 paper trades closed,{" "}
          <span className={desk2.unapproved ? "text-loss" : "text-muted"}>
            {desk2.unapproved} entered without an approved ticket
          </span>
          .{" "}
          {desk2.passed ? <span className="text-gain">Gate passed.</span> : <span className="text-muted">Needs 10, with none unapproved.</span>}
        </p>
      </Panel>

      <Panel title="Gate to Phase 4">
        <ScanGatePanel runs={runs} demo={isDemo()} />
      </Panel>

      <Panel title="Gate to live trading">
        <p className="text-sm">
          <span className="num font-semibold">{gate.trades}</span> of 40 paper trades closed, average{" "}
          <span className={tone(gate.avgR)}>{rMultiple(gate.avgR)}</span>.{" "}
          {gate.passed ? (
            <span className="text-gain">Gate passed: live can be switched on in Phase 4.</span>
          ) : (
            <span className="text-muted">Live stays locked until 40+ paper trades average above 0R.</span>
          )}
        </p>
      </Panel>
    </div>
  );
}
