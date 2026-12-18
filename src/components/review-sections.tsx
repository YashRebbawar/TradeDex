// Phase 4 Review sections: the weekly report, rule-break tracking and replay vs. real.

import Link from "next/link";
import { BREAK_GROUPS, type BreakGroup, type BreakRow, type ReplayCheck, type WeeklyReport } from "@/lib/weekly";
import { pct, rMultiple, tone, usd } from "@/lib/format";
import { Empty, Stat } from "./ui";

const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function WeekPicker({ week, prev, next, current, query }: { week: WeeklyReport; prev: string; next: string | null; current: boolean; query: string }) {
  const href = (w: string) => `/review?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(query)), week: w })}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <Link href={href(prev)} className="rounded-md border border-line px-2 py-1 hover:bg-panel-2">
        ← Earlier
      </Link>
      <span className="num font-medium">
        {shortDate(week.weekStart)} – {shortDate(week.weekEnd)} {week.weekEnd.slice(0, 4)}
        {current && <span className="ml-2 text-xs font-normal text-muted">this week, so far</span>}
      </span>
      {next ? (
        <Link href={href(next)} className="rounded-md border border-line px-2 py-1 hover:bg-panel-2">
          Later →
        </Link>
      ) : (
        <span className="px-2 py-1 text-muted" aria-hidden>
          Later →
        </span>
      )}
    </div>
  );
}

/** The weekly report: the same numbers the Saturday email carries. */
export function WeeklyReportView({ r }: { r: WeeklyReport }) {
  const paper = r.modes.find((m) => m.mode === "paper")!;
  const total = r.modes.reduce((a, m) => a + m.trades, 0);
  if (total === 0) return <Empty>No closed trades this week.</Empty>;
  return (
    <div className="grid gap-4">
      {r.modes.map((m) => (
        <div key={m.mode} className={m.mode === "live" ? "rounded-md border border-loss/40 p-3" : ""}>
          {r.modes.length > 1 && <h3 className={`mb-2 text-xs font-semibold uppercase tracking-wide ${m.mode === "live" ? "text-loss" : "text-muted"}`}>{m.mode}</h3>}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <Stat label="Closed trades" value={m.trades} sub={`${m.wins} won · ${m.losses} lost`} />
            <Stat label="Win rate" value={pct(m.winRate)} />
            <Stat label="Average" value={<span className={tone(m.avgR)}>{rMultiple(m.avgR)}</span>} sub={m.measured < m.trades ? `${m.trades - m.measured} without a stop` : undefined} />
            <Stat label="Total" value={<span className={tone(m.totalR)}>{rMultiple(m.totalR)}</span>} sub={usd(m.totalUsd, true)} />
            <Stat
              label="Best · worst"
              value={
                <span className="num text-base">
                  <span className={tone(m.best?.r)}>{rMultiple(m.best?.r)}</span> · <span className={tone(m.worst?.r)}>{rMultiple(m.worst?.r)}</span>
                </span>
              }
              sub={m.best && m.worst ? `${m.best.symbol} · ${m.worst.symbol}` : undefined}
            />
          </div>
          {m.bySetup.length > 0 && (
            <table className="num mt-3 w-full text-xs">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-1 font-medium">Setup</th>
                  <th className="py-1 text-right font-medium">Trades</th>
                  <th className="py-1 text-right font-medium">Avg R</th>
                  <th className="py-1 text-right font-medium">Total R</th>
                </tr>
              </thead>
              <tbody>
                {m.bySetup.map((s) => (
                  <tr key={s.setup}>
                    <td className="py-0.5">{s.setup}</td>
                    <td className="text-right">{s.trades}</td>
                    <td className={`text-right ${tone(s.avgR)}`}>{rMultiple(s.avgR)}</td>
                    <td className={`text-right ${tone(s.totalR)}`}>{rMultiple(s.totalR)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      <ul className="grid gap-1 text-sm">
        <li>
          <span className={r.tradesWithBreaks ? "text-loss" : "text-gain"}>
            {r.tradesWithBreaks} of {total} {total === 1 ? "trade" : "trades"} broke a rule
          </span>
          {r.ruleBreaks.length > 0 && <span className="text-muted">: {r.ruleBreaks.map((b) => `${b.label} ×${b.count}`).join(", ")}</span>}
        </li>
        <li>
          {r.replay.trades > 0 ? (
            <>
              Replay odds said {r.replay.expectedTarget.toFixed(1)} targets and {r.replay.expectedStop.toFixed(1)} stops in {r.replay.trades}{" "}
              {r.replay.trades === 1 ? "trade" : "trades"}; it was {r.replay.actualTarget} and {r.replay.actualStop}.
            </>
          ) : (
            <span className="text-muted">No trade this week had replay odds saved with its plan.</span>
          )}
        </li>
        <li>
          Reviewed {r.reviewed.thisWeek} of {total}
          {r.reviewed.unreviewed > 0 && (
            <>
              {" · "}
              <Link href={`/journal?reviewed=no&from=${r.weekStart}&to=${r.weekEnd}`} className="underline">
                review the other {r.reviewed.unreviewed} in the Journal
              </Link>
            </>
          )}
        </li>
        <li className="text-muted">
          Live gate: {r.gate.reviewed} of 40 paper trades reviewed, average {rMultiple(r.gate.avgR)} over {r.gate.closed}
          {r.gate.passed ? ", passed." : ", locked."}
          {paper.trades === 0 && " No paper trades this week."}
        </li>
      </ul>
    </div>
  );
}

/** Rule breaks by the plan's three kinds, with their cost in R and a weekly trend. */
export function BreakTrackingView({ rows, weeks }: { rows: BreakRow[]; weeks: string[] }) {
  if (rows.length === 0) return <Empty>No rule breaks recorded.</Empty>;
  const groups = (Object.keys(BREAK_GROUPS) as BreakGroup[]).filter((g) => rows.some((r) => r.group === g));
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="num w-full min-w-[620px] text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-2 font-medium">Rule</th>
            <th className="py-2 text-right font-medium">Times</th>
            <th className="py-2 text-right font-medium">R of those trades</th>
            <th className="py-2 text-right font-medium">Last</th>
            <th className="py-2 pl-4 font-medium">Weeks of {weeks.length > 0 ? `${shortDate(weeks[0])} → ${shortDate(weeks.at(-1)!)}` : ""}</th>
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g} className="divide-y divide-line">
            <tr>
              <th colSpan={5} scope="colgroup" className="pt-3 text-left text-xs font-semibold uppercase tracking-wide text-muted">
                {BREAK_GROUPS[g]}
              </th>
            </tr>
            {rows
              .filter((r) => r.group === g)
              .map((r) => (
                <tr key={r.kind + r.label}>
                  <td className="py-2">{r.label}</td>
                  <td className="py-2 text-right">{r.count}</td>
                  <td className={`py-2 text-right ${tone(r.totalR)}`}>{rMultiple(r.totalR)}</td>
                  <td className="py-2 text-right text-muted">{r.last}</td>
                  <td className="py-2 pl-4">
                    <span className="flex gap-1" aria-label={`Per week, oldest first: ${r.perWeek.join(", ")}`}>
                      {r.perWeek.map((n, i) => (
                        <span
                          key={weeks[i]}
                          title={`Week of ${weeks[i]}: ${n}`}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded text-[10px] ${n ? "bg-loss/20 text-loss" : "bg-panel-2 text-muted"}`}
                        >
                          {n || "·"}
                        </span>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
          </tbody>
        ))}
      </table>
      <p className="mt-2 text-xs text-muted">
        &quot;R of those trades&quot; adds up the trades that broke the rule (trades without a stop have no R). It shows what the breaks went
        with, not what they caused.
      </p>
    </div>
  );
}

/** Replay odds against what happened, to see whether the simulator is honest. */
export function ReplayCheckView({ c, demo }: { c: ReplayCheck; demo: boolean }) {
  if (c.trades === 0) return <Empty>No closed trade has replay odds saved with its plan yet. Plans sent from the Planner carry them.</Empty>;
  const row = (label: string, expected: number, actual: number) => (
    <tr>
      <td className="py-1">{label}</td>
      <td className="py-1 text-right">{expected.toFixed(1)}</td>
      <td className="py-1 text-right">{actual}</td>
    </tr>
  );
  return (
    <div className="grid gap-3 text-sm">
      {demo && <p className="text-xs text-warn">Demo: the sample trades&apos; replay odds are made up.</p>}
      <table className="num w-full max-w-md text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1 font-medium">Over {c.trades} trades</th>
            <th className="py-1 text-right font-medium">Replay expected</th>
            <th className="py-1 text-right font-medium">Happened</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {row("Target first", c.expectedTarget, c.actualTarget)}
          {row("Stop first", c.expectedStop, c.actualStop)}
          {row("Neither (flat-by or manual exit)", c.expectedNeither, c.actualNeither)}
          <tr>
            <td className="py-1">Average R</td>
            <td className={`py-1 text-right ${tone(c.predictedAvgR)}`}>{rMultiple(c.predictedAvgR)}</td>
            <td className={`py-1 text-right ${tone(c.actualAvgR)}`}>{rMultiple(c.actualAvgR)}</td>
          </tr>
        </tbody>
      </table>
      <p className="text-xs text-muted">
        Brier score for target-first odds: <span className="num">{c.brier?.toFixed(3)}</span> (0 is perfect; always saying 50% scores 0.25).
        {c.trades < 20 && ` With ${c.trades} trades this says little: luck can swing it either way.`} A manual exit before the stop or target
        counts as neither, which flatters neither.
      </p>
      <details>
        <summary className="cursor-pointer text-xs text-muted">Each trade</summary>
        <table className="num mt-2 w-full text-xs">
          <thead className="text-left text-muted">
            <tr>
              <th className="py-1 font-medium">Date</th>
              <th className="py-1 font-medium">Symbol</th>
              <th className="py-1 text-right font-medium">Target first</th>
              <th className="py-1 text-right font-medium">Stop first</th>
              <th className="py-1 font-medium pl-3">Outcome</th>
              <th className="py-1 text-right font-medium">R</th>
            </tr>
          </thead>
          <tbody>
            {c.rows
              .slice()
              .reverse()
              .map((x) => (
                <tr key={x.id}>
                  <td className="py-0.5">{x.date}</td>
                  <td>{x.symbol}</td>
                  <td className="text-right">{pct(x.pTarget)}</td>
                  <td className="text-right">{pct(x.pStop)}</td>
                  <td className="pl-3">{x.outcome}</td>
                  <td className={`text-right ${tone(x.r)}`}>{rMultiple(x.r)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
