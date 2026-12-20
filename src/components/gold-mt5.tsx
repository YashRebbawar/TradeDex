import type { Mt5, Mt5Trade } from "@/lib/data/gold";
import { Empty, Panel } from "@/components/ui";
import { Mt5Switch } from "@/components/gold-mt5-switch";

const usd = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`;
const tone = (n: number | null) => (n === null ? "" : n > 0 ? "text-gain" : n < 0 ? "text-loss" : "text-muted");
const ist = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const STALE_MS = 5 * 60_000;
const STAGE = ["", "stop at entry", "stop at first target"];

/** Automatic trading of the 5-minute signals on an MT5 demo account: connection, the switch, and every signal's order or skip. */
export function GoldMt5({ mt5, now }: { mt5: Mt5; now: Date }) {
  const s = mt5.status;
  const stale = !s || now.getTime() - new Date(s.at).getTime() > STALE_MS;
  const ready = Boolean(s && !stale && s.connected && s.demo && !s.error);
  const open = mt5.trades.filter((t) => t.status === "open");
  const closed = mt5.trades.filter((t) => t.status === "closed" && t.profit !== null);
  const pnl = closed.reduce((a, t) => a + (t.profit ?? 0), 0);
  const wins = closed.filter((t) => (t.profit ?? 0) > 0).length;
  const skipped = mt5.trades.filter((t) => t.status === "skipped" || t.status === "failed");
  const live = (t: Mt5Trade) =>
    s?.bid == null || s.ask == null || t.entry === null ? null : ((t.side === "buy" ? s.bid - t.entry : t.entry - s.ask) * (t.lots ?? 0.01) * 100);

  return (
    <Panel title="MT5 demo account" aside={<span className="text-xs text-muted">Real broker prices and fills, demo money</span>}>
      <div className="grid gap-5">
        <Connection mt5={mt5} stale={stale} />

        {s?.demo && (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Big
              label="Balance"
              value={s.balance != null ? `$${s.balance.toFixed(2)}` : "–"}
              sub={s.equity != null ? `equity $${s.equity.toFixed(2)} · ${s.live ? "live" : `as of ${ist(s.at)} IST`}` : undefined}
            />
            <Big label="Desk profit" value={closed.length ? usd(pnl) : "–"} className={tone(closed.length ? pnl : null)} sub={`${closed.length} closed trade${closed.length === 1 ? "" : "s"}`} />
            <Big label="Win rate" value={closed.length ? `${Math.round((wins / closed.length) * 100)}%` : "–"} sub={`${wins} of ${closed.length}`} />
            <Big label="Live spread" value={s.bid != null && s.ask != null ? `$${(s.ask - s.bid).toFixed(2)}` : "–"} sub={s.symbol ?? undefined} />
          </dl>
        )}
        {s?.demo && (
          <p className="text-xs text-muted">
            Balance and equity cover the whole demo account, including trades you place yourself in the Exness app. Desk profit counts only the desk&apos;s own trades.
          </p>
        )}

        <Mt5Switch on={mt5.on} ready={ready} hasOpen={open.length > 0} closing={mt5.closing} />
        {mt5.on && s?.paused && <p className="text-sm text-warn">{s.paused}</p>}

        {open.length > 0 && (
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Open</h3>
            {open.map((t) => {
              const l = live(t);
              return (
                <div key={t.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-panel-2/60 px-3 py-2 text-sm">
                  <span>
                    <Side side={t.side} /> {t.lots} lot at <span className="num">{t.entry?.toFixed(2) ?? "–"}</span>
                    <span className="num text-muted">
                      {" "}
                      · stop {t.sl?.toFixed(2) ?? "–"}, target {t.tp?.toFixed(2) ?? "–"}
                      {t.stage ? ` (${STAGE[t.stage]})` : ""} · {t.openedAt ? ist(t.openedAt) : ""} IST
                    </span>
                  </span>
                  <span className={`num ${tone(l)}`}>{l === null ? "–" : usd(l)}</span>
                </div>
              );
            })}
          </div>
        )}

        <div className="grid gap-2">
          <h3 className="text-sm font-medium">Signals on the demo account</h3>
          {mt5.trades.length === 0 ? (
            <Empty>Nothing yet. Once automatic trading is on, each new 5-minute signal shows here as an order, or with the reason it was skipped.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="num w-full min-w-[560px] text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="py-1 text-left font-normal">Signal (IST)</th>
                    <th className="py-1 text-left font-normal">Side</th>
                    <th className="py-1 text-right font-normal">Wanted</th>
                    <th className="py-1 text-right font-normal">Filled</th>
                    <th className="py-1 text-right font-normal">Exit</th>
                    <th className="py-1 text-right font-normal">Profit</th>
                    <th className="py-1 pl-3 text-left font-normal">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {mt5.trades.slice(0, 40).map((t) => (
                    <tr key={t.id} className="border-t border-line align-top">
                      <td className="py-1 pr-2 whitespace-nowrap">{ist(t.createdAt)}</td>
                      <td className="py-1 pr-2"><Side side={t.side} /></td>
                      <td className="py-1 text-right text-muted">{t.wanted.toFixed(2)}</td>
                      <td className="py-1 text-right">{t.entry?.toFixed(2) ?? "–"}</td>
                      <td className="py-1 text-right">{t.exit?.toFixed(2) ?? "–"}</td>
                      <td className={`py-1 text-right ${tone(t.profit)}`}>{t.profit === null ? (t.status === "open" ? "open" : "–") : usd(t.profit)}</td>
                      <td className={`py-1 pl-3 font-sans text-xs ${t.status === "failed" ? "text-loss" : "text-muted"}`}>
                        {t.status === "skipped" ? "Skipped: " : t.status === "failed" ? "Failed: " : ""}
                        {t.note || (t.status === "open" ? `spread $${t.spread?.toFixed(2) ?? "–"}` : "")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {skipped.length > 0 && <p className="text-xs text-muted">{skipped.length} of {mt5.trades.length} signals were skipped or refused; the note says why.</p>}
        </div>

        <p className="max-w-[75ch] text-xs text-muted">
          Limits: one trade at a time, 0.01 lot; no new trades after 3 losses or a 6% drop in an IST day; no order when the spread is above $0.80, the
          signal is over 5 minutes old, or price has run 30% of the risk past the entry. Past the first target the stop moves to entry, past the second to
          the first target, and a trade still open after 4 hours is closed.
        </p>
      </div>
    </Panel>
  );
}

function Connection({ mt5, stale }: { mt5: Mt5; stale: boolean }) {
  const s = mt5.status;
  if (!s)
    return (
      <p className="text-sm text-muted">
        Not set up. Open the setup form&apos;s optional keys and add your MT5 <b>demo</b> account number, password and server. The desk starts MT5 on the
        server and shows the account here within a few minutes.
      </p>
    );
  if (s.error) return <p role="alert" className="text-sm text-loss">{s.error}</p>;
  return (
    <p className="text-sm">
      <span className={stale || !s.connected ? "text-warn" : "text-gain"}>{stale ? "Not checked recently" : s.connected ? "Connected" : "Terminal offline"}</span>
      <span className="text-muted">
        {" "}
        · {s.company} · {s.server} · account {s.login} · {s.demo ? "demo" : "not demo"} · checked {ist(s.at)} IST
      </span>
    </p>
  );
}

function Side({ side }: { side: "buy" | "sell" }) {
  return <span className={side === "buy" ? "text-gain" : "text-loss"}>{side === "buy" ? "Buy" : "Sell"}</span>;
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
