import type { Paper, PaperTrade } from "@/lib/data/gold";
import { TRADES_FOR_A_RULE, nearestRule, patternOf, patterns } from "@/lib/gold-lessons";
import { Empty, Panel } from "@/components/ui";
import { Headline, SubHead, TradeRow, ist, tone, usd } from "@/components/gold-account-ui";

const RESULT: Record<string, string> = { tp1: "First target", tp2: "Second target", tp3: "Third target", stop: "Stopped", expired: "Closed at time limit", open: "Open" };
const GROUP: Record<string, string> = { setup: "Setup", ist_block: "IST hours", session: "Session", confidence: "Confidence", with_trend: "With the trend" };

/** The simulated Exness Standard account: balance, open trades and the latest closed trades, each opening to its lesson. */
export function GoldPaper({ paper, price }: { paper: Paper; price: number | null }) {
  const closed = paper.trades.filter((t) => t.status === "closed" && t.pnlUsd !== null);
  const open = paper.trades.filter((t) => t.status === "open");
  const pnl = closed.reduce((a, t) => a + (t.pnlUsd ?? 0), 0);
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
  const recent = closed.slice(0, 5);
  const older = closed.slice(5, 30);
  return (
    <Panel title="Paper account" aside={<span className="text-xs text-muted">Simulated, no broker</span>}>
      <div className="grid gap-5">
        <Headline
          balance={`$${(paper.start + pnl).toFixed(2)}`}
          sub={`started at $${paper.start.toFixed(0)}`}
          figures={[
            { label: "Profit", value: usd(pnl), className: tone(pnl) },
            { label: "Win rate", value: closed.length ? `${Math.round((wins / closed.length) * 100)}%` : "–" },
          ]}
        />

        {open.length > 0 && (
          <div>
            <SubHead>Open now</SubHead>
            <div className="divide-y divide-line">
              {open.map((t) => {
                const l = live(t);
                return <TradeRow key={t.id} side={t.side} frame={t.timeframe} title={t.setup} detail={`at ${t.entry.toFixed(2)} · ${ist(t.openedAt)} IST`} money={l === null ? "–" : usd(l)} moneyClass={tone(l)} />;
              })}
            </div>
          </div>
        )}

        <div>
          <SubHead>Latest trades · tap one for its lesson</SubHead>
          {closed.length === 0 ? (
            <Empty>No closed trades yet. Each new signal opens one here.</Empty>
          ) : (
            <>
              <ClosedList trades={recent} />
              {older.length > 0 && (
                <details className="group">
                  <summary className="cursor-pointer list-none py-2 text-xs text-accent">
                    <span className="group-open:hidden">Show {older.length} older</span>
                    <span className="hidden group-open:inline">Hide older</span>
                  </summary>
                  <ClosedList trades={older} />
                </details>
              )}
            </>
          )}
        </div>

        {closed.length > 0 && (
          <p className="num text-xs text-muted">
            {wins} of {closed.length} won · worst drop {usd(dd)} · spread paid ${spreadPaid.toFixed(2)}
          </p>
        )}
      </div>
    </Panel>
  );
}

function ClosedList({ trades }: { trades: PaperTrade[] }) {
  return (
    <ul className="divide-y divide-line">
      {trades.map((t) => (
        <li key={t.id}>
          <details>
            <summary className="cursor-pointer list-none">
              <TradeRow side={t.side} frame={t.timeframe} title={t.setup} detail={`${RESULT[t.result ?? "open"]} · ${ist(t.openedAt)} IST`} money={usd(t.pnlUsd ?? 0)} moneyClass={tone(t.pnlUsd)} />
            </summary>
            <div className="mb-2 grid gap-1.5 rounded-lg bg-panel-2/60 p-3 text-sm">
              {t.lessonBy === "claude" ? (
                <>
                  {t.wentWell && <Lesson label="Went well" text={t.wentWell} className="text-gain" />}
                  {t.wentWrong && <Lesson label="Went wrong" text={t.wentWrong} className="text-loss" />}
                  {t.learned && <Lesson label="Learned" text={t.learned} className="text-accent" />}
                </>
              ) : (
                <Lesson label={patternOf(t).title} text={patternOf(t).meaning} className={patternOf(t).good ? "text-gain" : "text-loss"} />
              )}
              <p className="num text-xs text-muted">
                Entry {t.entry.toFixed(2)} · {t.minutes ?? "–"} min · {t.r !== null ? `${t.r > 0 ? "+" : ""}${t.r.toFixed(2)}R` : "–"} · lesson by{" "}
                {t.lessonBy === "claude" ? "the daily Claude review" : "the desk"}
              </p>
            </div>
          </details>
        </li>
      ))}
    </ul>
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

/** What the paper account has learned, in plain words: the score, what keeps happening, and how close the first rule is. */
export function GoldLearning({ paper }: { paper: Paper }) {
  const closed = paper.trades.filter((t) => t.status === "closed" && t.pnlUsd !== null);
  if (!closed.length) return <Empty>Nothing learned yet. Lessons appear here after the first paper trade closes.</Empty>;
  const pnl = closed.reduce((a, t) => a + (t.pnlUsd ?? 0), 0);
  const wins = closed.filter((t) => (t.pnlUsd ?? 0) > 0).length;
  const next = nearestRule(paper.groups);
  const rules = paper.changes.filter((c) => c.status === "active");
  return (
    <div className="grid gap-5">
      <p>
        {closed.length} trade{closed.length === 1 ? "" : "s"}: {wins} won, {closed.length - wins} lost. Total <span className={`num font-semibold ${tone(pnl)}`}>{usd(pnl)}</span>.
        {closed.length < TRADES_FOR_A_RULE && <span className="text-muted"> Too early to judge.</span>}
      </p>

      <div className="grid gap-2">
        <SubHead>What happened in these trades</SubHead>
        <ul className="grid gap-2 lg:grid-cols-2">
          {patterns(closed).map(({ pattern, n, pnl: p }) => (
            <li key={pattern.key} className="flex items-start gap-3 rounded-xl bg-panel-2/60 p-3">
              <span className={`num w-9 shrink-0 text-center text-xl font-semibold ${pattern.good ? "text-gain" : "text-loss"}`}>{n}×</span>
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{pattern.title}</p>
                <p className="text-muted">{pattern.meaning}</p>
              </div>
              <span className={`num shrink-0 text-sm font-medium ${tone(p)}`}>{usd(p)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-2 text-sm">
        <SubHead>What the desk changed</SubHead>
        {rules.length > 0 ? (
          <ul className="grid gap-1">
            {rules.map((c) => (
              <li key={c.id}>
                {c.reason} <span className="num text-xs text-muted">{ist(c.madeAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>Nothing yet. It waits for {TRADES_FOR_A_RULE} trades of one kind, so it does not react to bad luck.</p>
        )}
        {next && next.n < TRADES_FOR_A_RULE && (
          <div className="grid gap-1.5">
            <div className="h-1.5 overflow-hidden rounded-full bg-panel-2" aria-hidden>
              <div className="h-full rounded-full bg-accent" style={{ width: `${(next.n / TRADES_FOR_A_RULE) * 100}%` }} />
            </div>
            <p className="text-xs text-muted">
              Closest: {next.name}, <span className="num">{next.n} of {TRADES_FOR_A_RULE}</span> trades
            </p>
          </div>
        )}
      </div>

      <details className="group">
        <summary className="cursor-pointer list-none text-xs text-accent">
          <span className="group-open:hidden">Show results by setup and time</span>
          <span className="hidden group-open:inline">Hide results by setup and time</span>
        </summary>
        <div className="mt-3">
          <Groups groups={paper.groups} />
        </div>
      </details>
    </div>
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
                    <td className="py-1 pr-2">{k === "with_trend" ? (name.toLowerCase() === "true" ? "Yes" : "No") : name}</td>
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
