import Link from "next/link";
import type { Mt5, Mt5Trade } from "@/lib/data/gold";
import { Empty, Panel } from "@/components/ui";
import { Mt5Switch } from "@/components/gold-mt5-switch";
import { Headline, SubHead, TradeRow, ist, tone, usd } from "@/components/gold-account-ui";

const STALE_MS = 5 * 60_000;
const STAGE = ["", " · stop moved to entry", " · stop moved to first target"];
const CLOSED_BY: Record<string, string> = { stop: "Hit the stop", target: "Hit the target", time: "Closed at its time limit", you: "Closed by you", broker: "Closed by the broker" };

/** Units in one lot: ounces of gold, or Bitcoins. */
const UNITS = { gold: 100, btc: 1 };

/** Automatic trading of one market's signals on an MT5 demo account: balance, the switch, open trades and the latest results. */
export function GoldMt5({ mt5, now, market = "gold", member = false }: { mt5: Mt5; now: Date; market?: keyof typeof UNITS; member?: boolean }) {
  const s = mt5.status;
  const stale = !s || now.getTime() - new Date(s.at).getTime() > STALE_MS;
  const ready = Boolean(s && !stale && s.connected && s.demo && !s.error);
  const open = mt5.trades.filter((t) => t.status === "open");
  const closed = mt5.trades.filter((t) => t.status === "closed" && t.profit !== null);
  const skipped = mt5.trades.filter((t) => t.status === "skipped" || t.status === "failed");
  const pnl = closed.reduce((a, t) => a + (t.profit ?? 0), 0);
  const wins = closed.filter((t) => (t.profit ?? 0) > 0).length;
  const live = (t: Mt5Trade) =>
    s?.bid == null || s.ask == null || t.entry === null ? null : (t.side === "buy" ? s.bid - t.entry : t.entry - s.ask) * (t.lots ?? 0.01) * UNITS[market];

  return (
    <Panel title="MT5 demo account" aside={s && !s.error ? <Status ok={!stale && s.connected} at={s.at} stale={stale} /> : undefined}>
      {!s && member ? (
        <p className="text-sm text-muted">
          Not connected yet. <Link href="/connect" className="text-accent underline">Add your MT5 demo account</Link> to trade the signals.
        </p>
      ) : !s ? (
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
              { label: market === "btc" ? "Bitcoin profit" : "Gold profit", value: closed.length ? usd(pnl) : "–", className: tone(closed.length ? pnl : null) },
              { label: "Win rate", value: closed.length ? `${Math.round((wins / closed.length) * 100)}%` : "–" },
            ]}
          />

          <div className="grid gap-2 rounded-xl bg-panel-2/60 p-3">
            <p className="text-sm">
              Automatic trading <span className={mt5.on ? "font-semibold text-gain" : "font-semibold text-muted"}>{mt5.on ? "on" : "off"}</span>
            </p>
            <Mt5Switch on={mt5.on} ready={ready} hasOpen={open.length > 0} closing={mt5.closing} market={market} />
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
            <div>
              <SubHead>Missed trades and why</SubHead>
              <MissedList trades={skipped.slice(0, 3)} />
              {skipped.length > 3 && (
                <details className="group">
                  <summary className="cursor-pointer list-none py-2 text-xs text-accent">
                    <span className="group-open:hidden">Show {Math.min(skipped.length, 20) - 3} older</span>
                    <span className="hidden group-open:inline">Hide older</span>
                  </summary>
                  <MissedList trades={skipped.slice(3, 20)} />
                </details>
              )}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

function MissedList({ trades }: { trades: Mt5Trade[] }) {
  return (
    <div className="divide-y divide-line">
      {trades.map((t) => (
        <TradeRow
          key={t.id}
          side={t.side}
          frame={t.timeframe}
          title={`at ${t.wanted.toFixed(2)}`}
          detail={
            <>
              <span className="block text-ink">{t.note || (t.status === "failed" ? "MT5 refused the order." : "No reason was recorded.")}</span>
              {ist(t.createdAt)} IST
            </>
          }
          money={t.status === "failed" ? "Refused" : "Missed"}
          moneyClass="text-xs text-warn"
        />
      ))}
    </div>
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
