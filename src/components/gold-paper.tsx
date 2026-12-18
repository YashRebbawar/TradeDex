import type { Paper, PaperTrade } from "@/lib/data/gold";
import { Empty, Panel } from "@/components/ui";

const usd = (n: number, sign = true) => `${sign && n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`;
const tone = (n: number | null) => (n === null ? "" : n > 0 ? "text-gain" : n < 0 ? "text-loss" : "text-muted");
const ist = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

const RESULT: Record<string, string> = { tp1: "First target", tp2: "Second target", tp3: "Third target", stop: "Stopped", expired: "Closed at time limit", open: "Open" };
const GROUP: Record<string, string> = { setup: "Setup", ist_block: "IST hours", session: "Session", confidence: "Confidence", with_trend: "With the trend" };

/** The simulated Exness Standard account: balance in dollars, open trades, closed trades with their lessons, and what it has learned. */
export function GoldPaper({ paper, price }: { paper: Paper; price: number | null }) {
  const closed = paper.trades.filter((t) => t.status === "closed" && t.pnlUsd !== null);
  const open = paper.trades.filter((t) => t.status === "open");
  const pnl = closed.reduce((a, t) => a + (t.pnlUsd ?? 0), 0);
  const balance = paper.start + pnl;
  const wins = closed.filter((t) => (t.pnlUsd ?? 0) > 0).length;
  const spreadPaid = closed.reduce((a, t) => a + t.spread * t.lots * 100, 0);
  let peak = paper.start;
  let eq = paper.start;
  let dd = 0;
  for (const t of [...closed].reverse()) {
    eq += t.pnlUsd ?? 0;
    peak = Math.max(peak, eq);
    dd = Math.min(dd, eq - peak);
  }
  const live = (t: PaperTrade) => (price === null ? null : ((price - t.entry) * (t.side === "buy" ? 1 : -1) - t.spread) * t.lots * 100);
  return (
    <Panel title="Paper account" aside={<span className="text-xs text-muted">Simulated Exness Standard, 0.01 lot, spread included</span>}>
      <div className="grid gap-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Big label="Balance" value={`$${balance.toFixed(2)}`} sub={`from $${paper.start.toFixed(0)}`} />
          <Big label="Profit" value={usd(pnl)} className={tone(pnl)} sub={closed.length ? `${((pnl / paper.start) * 100).toFixed(1)}%` : "no trades yet"} />
          <Big label="Win rate" value={closed.length ? `${Math.round((wins / closed.length) * 100)}%` : "–"} sub={`${wins} of ${closed.length}`} />
          <Big label="Worst drop" value={usd(dd)} className={tone(dd)} sub="from a high" />
          <Big label="Spread paid" value={`$${spreadPaid.toFixed(2)}`} sub="no commission" />
        </dl>

        {open.length > 0 && (
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Open</h3>
            {open.map((t) => {
              const l = live(t);
              return (
                <div key={t.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-panel-2/60 px-3 py-2 text-sm">
                  <span>
                    <span className={t.side === "buy" ? "text-gain" : "text-loss"}>{t.side === "buy" ? "Buy" : "Sell"}</span> {t.setup}{" "}
                    <span className="num text-muted">at {t.entry.toFixed(2)}, {ist(t.openedAt)} IST</span>
                  </span>
                  <span className="num">
                    <span className={tone(l)}>{l === null ? "–" : usd(l)}</span>
                    <span className="text-xs text-muted"> now · risk ${t.riskUsd.toFixed(2)}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div className="grid gap-2">
          <h3 className="text-sm font-medium">Closed trades and lessons</h3>
          {closed.length === 0 ? (
            <Empty>No closed paper trades yet. Each 5-minute signal opens one; the lesson appears when it closes and is rewritten by the daily Claude review.</Empty>
          ) : (
            <ul className="grid gap-2">
              {closed.slice(0, 30).map((t) => (
                <li key={t.id}>
                  <details className="group rounded-xl border border-line px-3 py-2">
                    <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                      <span className="min-w-0">
                        <span className={t.side === "buy" ? "text-gain" : "text-loss"}>{t.side === "buy" ? "Buy" : "Sell"}</span> {t.setup}
                        <span className="text-muted"> · {RESULT[t.result ?? "open"]} · {ist(t.openedAt)} IST</span>
                      </span>
                      <span className="num">
                        <span className={`font-medium ${tone(t.pnlUsd)}`}>{usd(t.pnlUsd ?? 0)}</span>
                        <span className="text-xs text-muted"> {t.r !== null ? `${t.r > 0 ? "+" : ""}${t.r.toFixed(2)}R` : ""}</span>
                      </span>
                    </summary>
                    <div className="mt-2 grid gap-2 border-t border-line pt-2 text-sm">
                      {t.wentWell && <Lesson label="Went well" text={t.wentWell} className="text-gain" />}
                      {t.wentWrong && <Lesson label="Went wrong" text={t.wentWrong} className="text-loss" />}
                      {t.learned && <Lesson label="Learned" text={t.learned} className="text-accent" />}
                      <p className="num text-xs text-muted">
                        Entry {t.entry.toFixed(2)}, spread ${t.spread.toFixed(2)}, {t.minutes ?? "–"} minutes, worst {t.mae?.toFixed(1) ?? "–"} points against, best{" "}
                        {t.mfe?.toFixed(1) ?? "–"} in favour. {t.context.session ? `${t.context.session} session, ` : ""}
                        {t.context.with_trend === false ? "against the trend" : "with the trend"}. Lesson by {t.lessonBy === "claude" ? "the daily Claude review" : "rules, until the daily review"}.
                      </p>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid gap-3">
          <h3 className="text-sm font-medium">What it has learned</h3>
          {paper.changes.length === 0 ? (
            <p className="text-sm text-muted">
              No learned rules yet. The daily Claude review adds at most one a week, and only when a group has lost money over at least 30 trades in both halves of its history.
            </p>
          ) : (
            <ul className="grid gap-1 text-sm">
              {paper.changes.map((c) => (
                <li key={c.id} className={c.status === "reverted" ? "text-muted line-through" : ""}>
                  <span className="num text-xs text-muted">{ist(c.madeAt)} </span>
                  {c.reason}
                </li>
              ))}
            </ul>
          )}
          <Groups groups={paper.groups} />
        </div>
      </div>
    </Panel>
  );
}

function Big({ label, value, sub, className = "" }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`num mt-0.5 font-display text-2xl font-semibold tracking-tight ${className}`}>{value}</dd>
      {sub && <dd className="text-xs text-muted">{sub}</dd>}
    </div>
  );
}

function Lesson({ label, text, className }: { label: string; text: string; className: string }) {
  return (
    <p>
      <span className={`font-medium ${className}`}>{label}: </span>
      {text}
    </p>
  );
}

function Groups({ groups }: { groups: Paper["groups"] }) {
  const keys = Object.keys(GROUP).filter((k) => groups[k] && Object.keys(groups[k]).length);
  if (!keys.length) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {keys.map((k) => (
        <div key={k} className="min-w-0">
          <table className="num w-full text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 text-left font-normal">{GROUP[k]}</th>
                <th className="py-1 text-right font-normal">Trades</th>
                <th className="py-1 text-right font-normal">Won</th>
                <th className="py-1 text-right font-normal">Profit</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(groups[k])
                .sort((a, b) => b[1].pnl - a[1].pnl)
                .map(([name, g]) => (
                  <tr key={name} className="border-t border-line">
                    <td className="py-1 pr-2">{k === "with_trend" ? (name === "true" ? "Yes" : "No") : name}</td>
                    <td className="py-1 text-right text-muted">{g.n}</td>
                    <td className="py-1 text-right text-muted">{Math.round(g.win * 100)}%</td>
                    <td className={`py-1 text-right ${tone(g.pnl)}`}>{usd(g.pnl)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
