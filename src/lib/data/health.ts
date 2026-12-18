import "server-only";
import { isDemo } from ".";
import { currentUserId } from "./desk";
import { supabaseServer } from "../supabase/server";

export type Incident = {
  id: string;
  kind: string;
  severity: "warn" | "critical";
  message: string;
  openedAt: string;
  resolvedAt: string | null;
  notifiedAt: string | null;
  notifyError: string | null;
};

export type Health = {
  demo: boolean;
  heartbeatAt: string | null;
  lastSync: string | null;
  lastError: string | null;
  lastDailyScan: string | null;
  lastNewsCheck: string | null;
  lastBackup: string | null;
  lastBackupBytes: number | null;
  calendarUntil: string | null;
  open: Incident[];
  recent: Incident[];
  test: { sentAt: string; statusCode: number | null; error: string | null } | null;
};

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? null : String(v));

function incident(r: Row): Incident {
  return {
    id: String(r.id),
    kind: String(r.kind),
    severity: r.severity === "critical" ? "critical" : "warn",
    message: String(r.message),
    openedAt: String(r.opened_at),
    resolvedAt: s(r.resolved_at),
    notifiedAt: s(r.notified_at),
    notifyError: s(r.notify_error),
  };
}

/** The desk's own health: when the worker last reported in, synced, scanned and backed up, and its incidents. */
export async function deskHealth(): Promise<Health> {
  if (isDemo()) {
    const now = new Date().toISOString();
    return {
      demo: true, heartbeatAt: now, lastSync: now, lastError: null, lastDailyScan: null, lastNewsCheck: null,
      lastBackup: null, lastBackupBytes: null, calendarUntil: null, open: [], recent: [], test: null,
    };
  }
  const db = await supabaseServer();
  const [ws, events, cal, test] = await Promise.all([
    db.from("worker_state").select("*").maybeSingle(),
    db.from("watchdog_events").select("*").neq("kind", "test").order("opened_at", { ascending: false }).limit(15),
    db.from("market_sessions").select("date").order("date", { ascending: false }).limit(1).maybeSingle(),
    db.rpc("watchdog_test_result").maybeSingle(),
  ]);
  const w = (ws.data ?? {}) as Row;
  const all = ((events.data ?? []) as Row[]).map(incident);
  const t = test.data as Row | null;
  return {
    demo: false,
    heartbeatAt: s(w.heartbeat_at),
    lastSync: s(w.last_fill_sync),
    lastError: s(w.last_error),
    lastDailyScan: s(w.last_daily_scan),
    lastNewsCheck: s(w.last_news_check),
    lastBackup: s(w.last_backup),
    lastBackupBytes: w.last_backup_bytes == null ? null : Number(w.last_backup_bytes),
    calendarUntil: s((cal.data as Row | null)?.date),
    open: all.filter((i) => !i.resolvedAt),
    recent: all.filter((i) => i.resolvedAt).slice(0, 8),
    test: t ? { sentAt: String(t.sent_at), statusCode: t.status_code == null ? null : Number(t.status_code), error: s(t.error) } : null,
  };
}

/** Open incidents only, for the banner on every page. */
export async function openIncidents(): Promise<Incident[]> {
  if (isDemo()) return [];
  const db = await supabaseServer();
  const { data } = await db.from("watchdog_events").select("*").is("resolved_at", null).order("opened_at", { ascending: false });
  return ((data ?? []) as Row[]).map(incident);
}

/** Sends a test email through the database's own path (Resend via pg_net), the one used when the worker is down. */
export async function sendWatchdogTest(): Promise<string> {
  if (isDemo()) return "Demo mode has no email.";
  await currentUserId();
  const db = await supabaseServer();
  const { data, error } = await db.rpc("watchdog_test");
  if (error) throw new Error(error.message);
  return String(data);
}

const BACKUP_TABLES = [
  "settings", "broker_accounts", "watchlist", "plans", "orders", "fills", "trades", "alerts",
  "scan_runs", "news_items", "audit_log", "worker_state", "watchdog_events",
] as const;

/** Every row you can read, table by table, as the signed-in user (row-level security applies). */
export async function backupNow(): Promise<Record<string, unknown>> {
  await currentUserId();
  const db = await supabaseServer();
  const tables: Record<string, unknown[]> = {};
  for (const t of BACKUP_TABLES) {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from(t).select("*").range(from, from + 999);
      if (error) throw new Error(`${t}: ${error.message}`);
      rows.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    tables[t] = rows;
  }
  return { format: "day-trading-desk-backup", version: 1, at: new Date().toISOString(), tables };
}
