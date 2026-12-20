import type { Mt5, Mt5Trade } from "@/lib/data/gold";
import { Empty, Panel } from "@/components/ui";
import { Mt5Switch } from "@/components/gold-mt5-switch";
import { Headline, SubHead, TradeRow, ist, tone, usd } from "@/components/gold-account-ui";

const STALE_MS = 5 * 60_000;
const STAGE = ["", " · stop moved to entry", " · stop moved to first target"];
const CLOSED_BY: Record<string, string> = { stop: "Hit the stop", target: "Hit the target", time: "Closed at its time limit", you: "Closed by you", broker: "Closed by the broker" };

/** Automatic trading of the gold signals of every timeframe on an MT5 demo account: balance, the switch, open trades and the latest results. */
export function GoldMt5({ mt5, now }: { mt5: Mt5; now: Date }) {
  const s = mt5.status;
  const stale = !s || now.getTime() - new Date(s.at).getTime() > STALE_MS;
  const ready = Boolean(s && !stale && s.connected && s.demo && !s.error);
  const open = mt5.trades.filter((t) => t.status === "open");
  const closed = mt5.trades.filter((t) => t.status === "closed" && t.profit !== null);
  const skipped = mt5.trades.filter((t) => t.status === "skipped" || t.status === "failed");
  const pnl = closed.reduce((a, t) => a + (t.profit ?? 0), 0);
  const wins = closed.filter((t) => (t.profit ?? 0) > 0).length;
  const live = (t: Mt5Trade) =>
    s?.bid == null || s.ask == null || t.entry === null ? null : (t.side === "buy" ? s.bid - t.entry : t.entry - s.ask) * (t.lots ?? 0.01) * 100;

  return (
    <Panel title="MT5 demo account" aside={s && !s.error ? <Status ok={!stale && s.connected} at={s.at} stale={stale} /> : undefined}>
      {!s ? (
        <p className="text-sm text-muted">
          Not set up. Add your MT5 <b>demo</b> account number, password and server in the setup form&apos;s optional keys. It shows here within a few minutes.
        </p>
      ) : s.error ? (
        <p role="alert" className="text-sm text-loss">{s.error}</p>
      ) : (
        <div className="grid gap-5">
          <Headline
            balance={s.balance != null ? `$${s.balance.toFixed(2)}` : "–"}
            sub={s.equity != null ? `equity $${s.equity.toFixed(2)} · ${s.live ? "live" : `as of ${ist(s.at)} IST`}` : undefined}
            figures={[
              { label: "Desk profit", value: closed.length ? usd(pnl) : "–", className: tone(closed.length ? pnl : null) },
              { label: "Win rate", value: closed.length ? `${Math.round((wins / closed.length) * 100)}%` : "–" },
            ]}
          />

          <div className="grid gap-2 rounded-xl bg-panel-2/60 p-3">
            <p className="text-sm">
              Automatic trading <span className={mt5.on ? "font-semibold text-gain" : "font-semibold text-muted"}>{mt5.on ? "on" : "off"}</span>
            </p>
            <Mt5Switch on={mt5.on} ready={ready} hasOpen={open.length > 0} closing={mt5.closing} />
            {mt5.on && s.paused && <p className="text-xs text-warn">{s.paused}</p>}
          </div>

          {open.length > 0 && (
            <div>
              <SubHead>Open now</SubHead>
              <div className="divide-y divide-line">
                {open.map((t) => {
                  const l = live(t);
                  return (
                    <TradeRow
                      key={t.id}
                      side={t.side}
                      frame={t.timeframe}
                      title={`${t.lots ?? 0.01} lot at ${t.entry?.toFixed(2) ?? "–"}`}
                      detail={`stop ${t.sl?.toFixed(2) ?? "–"} · target ${t.tp?.toFixed(2) ?? "–"}${STAGE[t.stage] ?? ""}`}
                      money={l === null ? "–" : usd(l)}
                      moneyClass={tone(l)}
                    />
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <SubHead>Latest trades</SubHead>
            {closed.length === 0 ? (
              <Empty>No closed trades yet. With automatic trading on, each new signal is placed here.</Empty>
            ) : (
              <div className="divide-y divide-line">
                {closed.slice(0, 5).map((t) => (
                  <TradeRow
                    key={t.id}
                    side={t.side}
                    frame={t.timeframe}
                    title={`at ${t.entry?.toFixed(2) ?? "–"}`}
                    detail={`${t.closedBy ? CLOSED_BY[t.closedBy] : "Closed"} · ${ist(t.closedAt ?? t.createdAt)} IST`}
                    money={usd(t.profit ?? 0)}
                    moneyClass={tone(t.profit)}
                  />
                ))}
              </div>
            )}
          </div>

          {skipped.length > 0 && (
            <details className="group text-sm">
              <summary className="cursor-pointer list-none text-xs text-accent">
                <span className="group-open:hidden">{skipped.length} signal{skipped.length === 1 ? "" : "s"} not placed · show why</span>
                <span className="hidden group-open:inline">Hide signals not placed</span>
              </summary>
              <ul className="mt-2 grid gap-1.5">
                {skipped.slice(0, 20).map((t) => (
                  <li key={t.id} className="text-xs">
                    <span className="num text-muted">{ist(t.createdAt)}</span>{" "}
                    <span className={t.status === "failed" ? "text-loss" : ""}>{t.note || (t.status === "failed" ? "Order refused" : "Skipped")}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </Panel>
  );
}

function Status({ ok, at, stale }: { ok: boolean; at: string; stale: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted">
      <span className={`size-2 rounded-full ${ok ? "bg-gain" : "bg-warn"}`} aria-hidden />
      {stale ? `Last seen ${ist(at)}` : ok ? "Connected" : "Reconnecting"}
    </span>
  );
}
