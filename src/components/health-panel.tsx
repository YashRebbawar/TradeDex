import type { Health, Incident } from "@/lib/data/health";
import { IST, formatIn, marketClock } from "@/lib/market-clock";
import { WatchdogTest } from "./watchdog-test";

function ago(iso: string | null, now: Date): string {
  if (!iso) return "never";
  const min = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
  const when = formatIn(new Date(iso), IST, true) + " IST";
  if (min < 1) return `just now (${when})`;
  if (min < 120) return `${min} min ago (${when})`;
  return when;
}

function Row({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b border-line/60 py-1.5 text-sm last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className={tone}>{value}</dd>
    </div>
  );
}

function IncidentItem({ i }: { i: Incident }) {
  const sev = i.severity === "critical" ? "text-loss" : "text-warn";
  return (
    <li className="grid gap-0.5 py-2 text-sm">
      <p>
        <span className={`font-medium ${i.resolvedAt ? "text-muted" : sev}`}>{i.resolvedAt ? "Cleared" : i.severity === "critical" ? "Problem" : "Check"}</span>{" "}
        · {i.message}
      </p>
      <p className="text-xs text-muted">
        {formatIn(new Date(i.openedAt), IST, true)} IST
        {i.resolvedAt && ` to ${formatIn(new Date(i.resolvedAt), IST, true)} IST`}
        {" · "}
        {i.notifiedAt ? "you were notified" : (i.notifyError ?? "not notified")}
      </p>
    </li>
  );
}

/** What the watchdog sees: is the worker alive, syncing, scanning and backing up, and what went wrong lately. */
export function HealthPanel({ health: h, now }: { health: Health; now: Date }) {
  if (h.demo) return <p className="text-sm text-muted">Demo mode has no worker to watch. With your own Supabase project this shows its health.</p>;
  const open = marketClock(now).open;
  const beatMin = h.heartbeatAt ? (now.getTime() - Date.parse(h.heartbeatAt)) / 60_000 : Infinity;
  const alive = beatMin <= 10;
  return (
    <div className="grid gap-4">
      <dl>
        <Row
          label="Worker"
          value={alive ? `running, reported in ${ago(h.heartbeatAt, now)}` : `quiet since ${ago(h.heartbeatAt, now)}${open ? "" : " (fine while the market is closed)"}`}
          tone={alive ? "text-gain" : open ? "text-loss" : "text-muted"}
        />
        <Row label="Last fill sync" value={ago(h.lastSync, now)} />
        {h.lastError && <Row label="Last sync error" value={h.lastError} tone="text-warn" />}
        <Row label="Pre-market scan" value={h.lastDailyScan ?? "never"} />
        <Row label="News check" value={ago(h.lastNewsCheck, now)} />
        <Row
          label="Daily backup on the Sprite"
          value={h.lastBackup ? `${h.lastBackup}${h.lastBackupBytes ? `, ${Math.max(1, Math.round(h.lastBackupBytes / 1024))} KB` : ""}` : "not yet (runs after 17:00 New York)"}
        />
        <Row label="Market calendar from Alpaca" value={h.calendarUntil ? `to ${h.calendarUntil}` : "not read yet (fixed list in use)"} />
      </dl>

      <div>
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Open problems</h3>
        {h.open.length === 0 ? (
          <p className="text-sm text-gain">None.</p>
        ) : (
          <ul className="divide-y divide-line/60">
            {h.open.map((i) => (
              <IncidentItem key={i.id} i={i} />
            ))}
          </ul>
        )}
        {h.recent.length > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer text-xs text-muted">Recently cleared ({h.recent.length})</summary>
            <ul className="divide-y divide-line/60">
              {h.recent.map((i) => (
                <IncidentItem key={i.id} i={i} />
              ))}
            </ul>
          </details>
        )}
      </div>

      <div className="grid gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted">How it reaches you</h3>
        <p className="text-xs text-muted">
          The worker sends a push (and an email for anything critical) when sync fails for 10 minutes, the broker and the desk disagree on a
          position, or a position is still open after flat-by. If the worker itself stops during market hours, Supabase notices within 5 minutes
          and emails you directly, so that message arrives even with the Sprite down. Email needs a notify email above and a Resend key on the
          Sprite.
        </p>
        <WatchdogTest />
        {h.test && (
          <p className="text-xs text-muted">
            Last test {formatIn(new Date(h.test.sentAt), IST, true)} IST:{" "}
            {h.test.error ? (
              <span className="text-warn">{h.test.error}</span>
            ) : h.test.statusCode == null ? (
              "waiting for Resend's answer"
            ) : h.test.statusCode < 300 ? (
              <span className="text-gain">accepted by Resend ({h.test.statusCode})</span>
            ) : (
              <span className="text-warn">refused by Resend ({h.test.statusCode})</span>
            )}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <a href="/settings/backup" className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-panel-2">
          Download a backup now
        </a>
        <span className="text-xs text-muted">All your desk data as one JSON file. No keys are in it.</span>
      </div>
    </div>
  );
}
