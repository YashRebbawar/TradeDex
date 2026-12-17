import { rMultiple, tone, usd } from "@/lib/format";

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <h1 className="text-xl font-semibold">{title}</h1>
      {children}
    </header>
  );
}

export function Panel({ title, children, className = "" }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-panel p-4 ${className}`}>
      {title && <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">{title}</h2>}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, className = "" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="text-xs text-muted">{label}</div>
      <div className="num text-lg font-semibold">{value}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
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
        className="mt-1.5 h-1.5 rounded-full bg-panel-2"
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
  return <p className="py-6 text-center text-sm text-muted">{children}</p>;
}

export function LoadingBlock() {
  return <div className="h-40 animate-pulse rounded-xl border border-line bg-panel" aria-label="Loading" />;
}
