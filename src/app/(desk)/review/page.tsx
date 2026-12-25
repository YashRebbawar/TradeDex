import type { Metadata } from "next";
import { ownerOnly } from "@/lib/access";
import { Suspense } from "react";
import { connection } from "next/server";
import { getDesk } from "@/lib/data";
import { deskGate, equityCurve, maxDrawdown, ruleBreaks, statsBySetup, summarize } from "@/lib/review";
import { breakTracking, lastWeeks, liveGate, replayVsReal, shiftWeek, weekStartOf, weeklyReport, GATE_REVIEWED } from "@/lib/weekly";
import { planReplays } from "@/lib/data/desk";
import { BreakTrackingView, ReplayCheckView, WeekPicker, WeeklyReportView } from "@/components/review-sections";
import Link from "next/link";
import { pct, rMultiple, tone, usd } from "@/lib/format";
import { Empty, LoadingBlock, PageHeader, Panel, Stat } from "@/components/ui";
import { RChart } from "@/components/r-chart";
import { ScanGatePanel } from "@/components/scan-gate";
import { isDemo } from "@/lib/data";
import { listScanRuns } from "@/lib/data/scan";
import { tradingDaysBack } from "@/lib/data/demo";
import { zonedParts } from "@/lib/market-clock";

export const metadata: Metadata = { title: "Review" };

export default function ReviewPage({ searchParams }: PageProps<"/review">) {
  return (
    <>
      <PageHeader title="Review" />
      <Suspense fallback={<LoadingBlock />}>
        <Review searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const WEEK = /^\d{4}-\d{2}-\d{2}$/;

async function Review({ searchParams }: { searchParams: PageProps<"/review">["searchParams"] }) {
  await connection();
  await ownerOnly();
  const now = new Date();
  const sp = await searchParams;
  const today = zonedParts(now).date;
  const [desk, runs] = await Promise.all([getDesk(now), listScanRuns(now, tradingDaysBack(today, 6))]);
  const hasLive = desk.trades.some((t) => !t.paper);
  const mode = hasLive && sp.mode === "live" ? "live" : "paper";
  // Stats never mix paper and live money.
  const trades = desk.trades.filter((t) => t.paper === (mode === "paper"));
  const replays = await planReplays([...new Set(desk.trades.map((t) => t.planId).filter((x): x is string => !!x))]);
  const demoOdds = Object.values(replays).some((r) => r.demo);

  const thisWeek = weekStartOf(today);
  const asked = typeof sp.week === "string" && WEEK.test(sp.week) ? weekStartOf(sp.week) : thisWeek;
  const week = asked > thisWeek ? thisWeek : asked;
  const report = weeklyReport(desk.trades, replays, week, now);
  const weeks = lastWeeks(today, 8);

  const all = summarize("All setups", trades);
  const rows = statsBySetup(trades);
  const curve = equityCurve(trades);
  const dd = maxDrawdown(curve);
  const breaks = ruleBreaks(trades);
  const tracked = breakTracking(trades, weeks);
  const check = replayVsReal(trades, replays);
  const gate = liveGate(desk.trades, now);
  const desk2 = deskGate(desk.trades);
  const unmeasured = all.trades - all.measured;
  const query = mode === "live" ? "mode=live" : "";

  return (
    <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
      {hasLive && (
        <nav aria-label="Account" className="flex gap-2 text-sm">
          {(["paper", "live"] as const).map((m) => (
            <Link
              key={m}
              href={m === "live" ? `/review?mode=live&week=${week}` : `/review?week=${week}`}
              aria-current={mode === m ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${mode === m ? "border-accent text-accent" : "border-line hover:bg-panel-2"}`}
            >
              {m === "paper" ? "Paper" : "Live"}
            </Link>
          ))}
        </nav>
      )}

      <Panel title="Weekly report">
        <div className="grid grid-cols-1 gap-4 [&>*]:min-w-0">
          <WeekPicker week={report} prev={shiftWeek(week, -1)} next={week < thisWeek ? shiftWeek(week, 1) : null} current={week === thisWeek} query={query} />
          <WeeklyReportView r={report} />
          <p className="text-xs text-muted">
            Monday to Friday, by the New York trading day of the entry. The worker emails the finished week each Saturday at 08:00 IST.
          </p>
        </div>
      </Panel>

      <Panel title={mode === "live" ? "Live, all time" : "Paper, all time"}>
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
            <h3 className="mb-1 mt-4 section-label">Drawdown from the peak</h3>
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

      <Panel title="Rule-break tracking">
        <BreakTrackingView rows={tracked} weeks={weeks} />
      </Panel>

      <Panel title="Replay odds vs. real outcomes">
        <ReplayCheckView c={check} demo={demoOdds} />
      </Panel>

      <Panel title={`Trades that broke a rule (${breaks.length})`}>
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
          <span className="num font-semibold">{gate.reviewed}</span> of {GATE_REVIEWED} paper trades reviewed; average{" "}
          <span className={tone(gate.avgR)}>{rMultiple(gate.avgR)}</span> over all {gate.closed} closed paper trades with a stop;{" "}
          {gate.monthOk ? "a month of paper results." : "under a month of paper results."}{" "}
          {gate.passed ? (
            <span className="text-gain">Gate passed: the live switch in Settings is unlocked.</span>
          ) : (
            <span className="text-muted">Live stays locked until all three hold.</span>
          )}
        </p>
        <div
          className="mt-3 h-1.5 max-w-md rounded-full bg-panel-2"
          role="progressbar"
          aria-label="Paper trades reviewed"
          aria-valuemin={0}
          aria-valuemax={GATE_REVIEWED}
          aria-valuenow={Math.min(gate.reviewed, GATE_REVIEWED)}
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(1, gate.reviewed / GATE_REVIEWED) * 100}%` }} />
        </div>
      </Panel>
    </div>
  );
}
