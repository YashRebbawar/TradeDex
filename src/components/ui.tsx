import { rMultiple, tone, usd } from "@/lib/format";

/** What each page is for: one plain sentence under the title. */
const ABOUT: Record<string, string> = {
  Today: "Your open trades, today's limits and where the session stands.",
  Scanner: "Setups the worker found before the open and after the first minutes.",
  "Watchlist and news": "Names you follow, with news and earnings dates.",
  Planner: "Build one trade: entry, stop, target, odds and size, before anything is sent.",
  "Order desk": "Tickets waiting for your yes, and orders at the broker.",
  Journal: "Every trade, with what you planned and what happened.",
  Review: "How your trading is going, week by week and setup by setup.",
  Alerts: "Price, stop and time alerts, and where they reach you.",
  Settings: "Your budget, limits, time rules and how the desk is running.",
  "Gold signals": "Spot gold (XAU/USD) scalping signals, read from 5-minute candles by the xauusd-trading skill's rules. Signals only: nothing goes to a broker.",
};

export function PageHeader({ title, children, about }: { title: string; children?: React.ReactNode; about?: string }) {
  const line = about ?? ABOUT[title];
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-gradient pb-1 font-display text-[2.2rem] font-semibold leading-none tracking-tight md:text-[2.8rem]">{title}</h1>
        {line && <p className="mt-2 max-w-[60ch] text-sm text-muted">{line}</p>}
      </div>
      {children}
    </header>
  );
}

export function Panel({ title, children, className = "", aside }: { title?: string; children: React.ReactNode; className?: string; aside?: React.ReactNode }) {
  return (
    <section className={`glass spotlight rounded-2xl p-5 ${className}`}>
      {(title || aside) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="section-label">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, className = "" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="text-xs text-muted">{label}</div>
      <div className="num mt-0.5 font-display text-2xl font-semibold tracking-tight">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Result({ r, usd: dollars }: { r: number | null; usd: number | null }) {
  return (
    <span className="num">
      <span className={`font-semibold ${tone(r ?? dollars)}`}>{rMultiple(r)}</span>{" "}
      <span className={`text-xs ${tone(dollars)}`}>{usd(dollars, true)}</span>
    </span>
  );
}

/** A used/limit meter that turns amber at 2/3 and red when full. */
export function Meter({ used, limit, label, format }: { used: number; limit: number; label: string; format: (n: number) => string }) {
  const share = limit > 0 ? Math.min(1, used / limit) : 1;
  const color = share >= 1 ? "bg-loss" : share >= 2 / 3 ? "bg-warn" : "bg-gain";
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="num">
          {format(used)} <span className="text-muted">of {format(limit)}</span>
        </span>
      </div>
      <div
        className="mt-2 h-2 rounded-full bg-panel-2 ring-1 ring-line/60 ring-inset"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
      >
        <div className={`h-full rounded-full ${color}`} style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-4 py-7 text-center text-sm text-muted">{children}</p>;
}

export function LoadingBlock() {
  return <div className="glass h-40 animate-pulse rounded-2xl" aria-label="Loading" />;
}
