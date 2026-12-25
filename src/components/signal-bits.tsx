import type { MacroEvent } from "@/lib/calendar";
import { blockWindow } from "@/lib/calendar";
import { ist } from "@/components/gold-account-ui";
import type { Mt5Result } from "@/lib/gold-mt5";

// Pieces the gold and Bitcoin signal pages share.

export function Fact({ label, value, note, warn = false }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`num mt-0.5 font-medium ${warn ? "text-warn" : ""}`}>{value}</dd>
      {note && <dd className="text-xs text-muted">{note}</dd>}
    </div>
  );
}

/** The next US release around which no signal is given. `events` null: the calendar could not be read. */
export function NewsPause({ events, now }: { events: MacroEvent[] | null; now: Date }) {
  const next = (events ?? [])
    .filter((e) => e.timeKnown && (e.top || e.kind === "policy_rate"))
    .map((e) => {
      const [before, after] = blockWindow(e);
      const t = new Date(e.at).getTime();
      return { name: e.name, from: new Date(t - before * 60_000), to: new Date(t + after * 60_000) };
    })
    .filter((e) => e.to > now)
    .sort((a, b) => a.from.getTime() - b.from.getTime())[0];
  return (
    <Fact
      label="Next news pause"
      value={events === null ? "Unknown" : next ? `${ist(next.from.toISOString())} IST` : "None this week"}
      note={next ? `${next.name}, no new signals until ${ist(next.to.toISOString()).split(", ").pop()}` : undefined}
    />
  );
}

export function Checks({ items }: { items: { ok: boolean; text: string }[] }) {
  return (
    <ul className="grid gap-1.5 text-sm">
      {items.map((c) => (
        <li key={c.text} className="flex gap-2">
          <span className={c.ok ? "text-gain" : "text-muted"} aria-hidden>{c.ok ? "✓" : "○"}</span>
          <span className="sr-only">{c.ok ? "Met:" : "Not met:"}</span>
          <span className={c.ok ? "" : "text-muted"}>{c.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function LevelTiles({ levels }: { levels: { label: string; value: string; note: string }[] }) {
  return (
    <dl className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
      {levels.map((l) => (
        <div key={l.label} className="rounded-xl bg-panel-2/60 px-3 py-2.5">
          <dt className="text-xs text-muted">{l.label}</dt>
          <dd className="num text-lg font-semibold">{l.value}</dd>
          <dd className="text-xs text-muted">{l.note}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Mt5Line({ r, stopNow }: { r: Mt5Result; stopNow: string | null }) {
  return (
    <p className="mt-2 text-sm">
      <span className={`font-medium ${r.traded ? "text-gain" : "text-warn"}`}>{r.traded ? "Traded on MT5 demo:" : "Not traded on MT5 demo:"}</span> {r.text}
      {stopNow !== null && <>, stop now at <span className="num">{stopNow}</span></>}
    </p>
  );
}

/** One finished signal as a row that opens to `children`. */
export function SignalRow({ side, title, detail, money, moneyClass, sub, children }: {
  side: "buy" | "sell"; title: React.ReactNode; detail: string; money: string; moneyClass: string; sub?: string; children: React.ReactNode;
}) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm">
        <span className="min-w-0">
          <span className="block"><span className={`font-medium ${side === "buy" ? "text-gain" : "text-loss"}`}>{side === "buy" ? "Buy" : "Sell"}</span> {title}</span>
          <span className="block text-xs text-muted">{detail}</span>
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <span className="text-right">
            <span className={`num block font-medium ${moneyClass}`}>{money}</span>
            {sub && <span className="num block text-xs text-muted">{sub}</span>}
          </span>
          <span aria-hidden className="size-2 rotate-45 border-b-2 border-r-2 border-muted transition-transform group-open:-rotate-135" />
        </span>
      </summary>
      <div className="mb-3 grid gap-3 rounded-xl bg-panel-2/60 p-4 text-sm">{children}</div>
    </details>
  );
}
