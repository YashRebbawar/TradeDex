import type { ReactNode } from "react";

// Small pieces shared by the two account cards on the Gold account page.

export const usd = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`;
export const tone = (n: number | null) => (n === null ? "" : n > 0 ? "text-gain" : n < 0 ? "text-loss" : "text-muted");
export const ist = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

/** The card's headline: the balance large, then up to two small figures beside or under it. */
export function Headline({ balance, sub, figures }: { balance: string; sub?: ReactNode; figures: { label: string; value: string; className?: string }[] }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div>
        <div className="text-xs text-muted">Balance</div>
        <div className="num font-display text-3xl font-semibold tracking-tight">{balance}</div>
        {sub && <div className="text-xs text-muted">{sub}</div>}
      </div>
      <dl className="flex gap-6">
        {figures.map((f) => (
          <div key={f.label} className="text-right">
            <dt className="text-xs text-muted">{f.label}</dt>
            <dd className={`num text-lg font-semibold ${f.className ?? ""}`}>{f.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const FRAME: Record<string, string> = { "5min": "5m", "15min": "15m", "1h": "1h" };

/** One trade as two short lines: timeframe, side and name with the money on the right, then the outcome and time. */
export function TradeRow({
  side,
  frame,
  title,
  detail,
  money,
  moneyClass = "",
}: {
  side: "buy" | "sell";
  frame?: string;
  title?: string;
  detail: ReactNode;
  money: string;
  moneyClass?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-sm">
      <div className="min-w-0">
        <div className="truncate">
          {frame && <span className="num mr-1.5 rounded bg-panel-2 px-1.5 py-0.5 text-[11px] text-muted">{FRAME[frame] ?? frame}</span>}
          <span className={side === "buy" ? "text-gain" : "text-loss"}>{side === "buy" ? "Buy" : "Sell"}</span>
          {title && <span> {title}</span>}
        </div>
        <div className="text-xs text-muted">{detail}</div>
      </div>
      <div className={`num shrink-0 font-medium ${moneyClass}`}>{money}</div>
    </div>
  );
}

export function SubHead({ children }: { children: ReactNode }) {
  return <h3 className="text-xs font-medium text-muted">{children}</h3>;
}
