import "server-only";
import { randomUUID } from "node:crypto";
import type { AlertRule, OrderTicket, PlanRow } from "../types";
import type { ReplayOdds } from "../weekly";
import { supabaseServer } from "../supabase/server";
import { supabaseAdmin } from "../supabase/admin";
import { store } from "./demo";
import { isDemo } from "./index";
import { getAccess } from "../access";

// Plans, order tickets, alerts and the audit log.
// Demo mode keeps them in memory; otherwise Supabase. Orders and audit rows are
// written with the service role, scoped to the signed-in user's verified id.

export class NotSignedIn extends Error {}

/** The owner's id. Every action goes through this unless it is meant for members, so members can do nothing by default. */
export async function currentUserId(): Promise<string> {
  const access = await getAccess();
  if (!access) throw new NotSignedIn("Sign in again.");
  if (access.role !== "owner") throw new NotSignedIn("Only the desk's owner can do this.");
  return access.userId;
}

/** Anyone who may use the desk, members too: only for a person's own gold and Bitcoin trading. */
export async function signedInUserId(): Promise<string> {
  const access = await getAccess();
  if (!access) throw new NotSignedIn("Sign in again.");
  return access.userId;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function orderFromRow(r: Row): OrderTicket {
  return {
    id: String(r.id),
    planId: (r.plan_id as string) ?? null,
    kind: r.kind as OrderTicket["kind"],
    symbol: String(r.symbol),
    fingerprint: String(r.fingerprint),
    payload: r.payload as OrderTicket["payload"],
    riskVerdict: (r.risk_verdict as OrderTicket["riskVerdict"]) ?? null,
    riskReasons: (r.risk_reasons as string[]) ?? [],
    checkedAt: (r.checked_at as string) ?? null,
    approvedAt: (r.approved_at as string) ?? null,
    brokerOrderId: (r.broker_order_id as string) ?? null,
    brokerStatus: (r.broker_status as string) ?? null,
    legs: (r.legs as OrderTicket["legs"]) ?? [],
    status: r.status as OrderTicket["status"],
    error: (r.error as string) ?? null,
    paper: Boolean(r.paper),
    createdAt: String(r.created_at),
  };
}

const orderPatchToRow = (p: Partial<OrderTicket>): Row => {
  const map: Record<string, string> = {
    riskVerdict: "risk_verdict",
    riskReasons: "risk_reasons",
    checkedAt: "checked_at",
    brokerOrderId: "broker_order_id",
    brokerStatus: "broker_status",
    approvedAt: "approved_at",
  };
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [map[k] ?? k, v]));
};

export async function listOrders(sinceIso: string): Promise<OrderTicket[]> {
  if (isDemo()) return store.orders.filter((o) => o.createdAt >= sinceIso).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const db = await supabaseServer();
  const { data, error } = await db.from("orders").select("*").gte("created_at", sinceIso).order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map(orderFromRow);
}

export async function getOrder(id: string): Promise<OrderTicket | null> {
  if (isDemo()) return store.orders.find((o) => o.id === id) ?? null;
  const db = await supabaseServer();
  const { data } = await db.from("orders").select("*").eq("id", id).maybeSingle();
  return data ? orderFromRow(data) : null;
}

export async function insertOrder(o: Omit<OrderTicket, "id" | "createdAt">, userId: string): Promise<OrderTicket> {
  if (isDemo()) {
    const row: OrderTicket = { ...o, id: randomUUID(), createdAt: new Date().toISOString() };
    store.orders.push(row);
    return row;
  }
  const { data, error } = await supabaseAdmin()
    .from("orders")
    .insert({
      user_id: userId,
      plan_id: o.planId,
      kind: o.kind,
      symbol: o.symbol,
      fingerprint: o.fingerprint,
      payload: o.payload,
      risk_verdict: o.riskVerdict,
      risk_reasons: o.riskReasons,
      checked_at: o.checkedAt,
      status: o.status,
      paper: o.paper,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return orderFromRow(data);
}

/**
 * Moves a ticket from waiting to submitting, once. Two taps, two tabs or a
 * replayed request cannot both win: the update only matches a waiting row.
 */
export async function claimOrder(id: string, userId: string, fingerprint: string): Promise<boolean> {
  const now = new Date().toISOString();
  if (isDemo()) {
    const o = store.orders.find((x) => x.id === id);
    if (!o || o.status !== "waiting" || o.fingerprint !== fingerprint) return false;
    Object.assign(o, { status: "submitting", approvedAt: now });
    return true;
  }
  const { data, error } = await supabaseAdmin()
    .from("orders")
    .update({ status: "submitting", approved_by: userId, approved_at: now })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "waiting")
    .eq("fingerprint", fingerprint)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length === 1;
}

export async function updateOrder(id: string, userId: string, patch: Partial<OrderTicket>): Promise<void> {
  if (isDemo()) {
    const o = store.orders.find((x) => x.id === id);
    if (o) Object.assign(o, patch);
    return;
  }
  const { error } = await supabaseAdmin().from("orders").update(orderPatchToRow(patch)).eq("id", id).eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function insertPlan(p: Omit<PlanRow, "id" | "createdAt">): Promise<string> {
  if (isDemo()) {
    const id = randomUUID();
    store.plans.push({ ...p, id, createdAt: new Date().toISOString() });
    return id;
  }
  const db = await supabaseServer();
  const { data, error } = await db
    .from("plans")
    .insert({
      symbol: p.symbol,
      date: p.date,
      setup: p.setup,
      entry: p.entry,
      or_high: p.orHigh,
      or_low: p.orLow,
      stop: p.stop,
      stop_rule: p.stopRule,
      target: p.target,
      target_r: p.targetR,
      flat_by: p.flatBy,
      status: p.status,
      replay: p.replay,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return String(data.id);
}

export async function setPlanStatus(id: string, status: string): Promise<void> {
  if (isDemo()) {
    const p = store.plans.find((x) => x.id === id);
    if (p) p.status = status;
    return;
  }
  const db = await supabaseServer();
  await db.from("plans").update({ status }).eq("id", id);
}

/** The replay odds saved with each plan, by plan id; plans without a successful replay are left out. */
export async function planReplays(ids: string[]): Promise<Record<string, ReplayOdds & { demo?: boolean }>> {
  const out: Record<string, ReplayOdds & { demo?: boolean }> = {};
  const keep = (id: string, r: PlanRow["replay"]) => {
    if (r && r.ok) out[id] = { pTarget: r.pTarget, pStop: r.pStop, pNeither: r.pNeither, avgR: r.avgR, demo: r.demoData };
  };
  if (isDemo()) {
    for (const p of store.plans) if (ids.includes(p.id)) keep(p.id, p.replay);
    for (const id of ids) if (!out[id] && id.startsWith("demo-plan-")) out[id] = demoOdds(id);
    return out;
  }
  if (ids.length === 0) return out;
  const db = await supabaseServer();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("plans").select("id, replay").in("id", ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) keep(String(r.id), r.replay as PlanRow["replay"]);
  }
  return out;
}

/** Made-up replay odds for the demo's sample plans, steady per plan. */
function demoOdds(id: string): ReplayOdds & { demo: boolean } {
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const pTarget = 0.2 + (h % 25) / 100;
  const pStop = 0.25 + ((h >> 5) % 25) / 100;
  const pNeither = Math.round((1 - pTarget - pStop) * 100) / 100;
  return { pTarget, pStop, pNeither, avgR: Math.round((pTarget * 2 - pStop) * 100) / 100, demo: true };
}

export async function listPlans(date: string): Promise<PlanRow[]> {
  if (isDemo()) return store.plans.filter((p) => p.date === date);
  const db = await supabaseServer();
  const { data, error } = await db.from("plans").select("*").eq("date", date).order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: Row) => ({
    id: String(r.id),
    symbol: String(r.symbol),
    date: String(r.date),
    setup: String(r.setup),
    entry: Number(r.entry),
    orHigh: num(r.or_high),
    orLow: num(r.or_low),
    stop: Number(r.stop),
    stopRule: String(r.stop_rule ?? ""),
    target: Number(r.target),
    targetR: num(r.target_r),
    flatBy: String(r.flat_by).slice(0, 5),
    status: String(r.status),
    replay: (r.replay as PlanRow["replay"]) ?? null,
    createdAt: String(r.created_at),
  }));
}

function alertFromRow(r: Row): AlertRule {
  return {
    id: String(r.id),
    type: r.type as AlertRule["type"],
    symbol: (r.symbol as string) ?? null,
    level: num(r.level),
    time: r.time ? String(r.time).slice(0, 5) : null,
    date: (r.date as string) ?? null,
    planId: (r.plan_id as string) ?? null,
    note: String(r.note ?? ""),
    firedAt: (r.fired_at as string) ?? null,
    channel: (r.channel as AlertRule["channel"]) ?? "push",
    createdAt: String(r.created_at),
  };
}

export async function listAlerts(): Promise<AlertRule[]> {
  if (isDemo()) return [...store.alerts].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const db = await supabaseServer();
  const { data, error } = await db.from("alerts").select("*").order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error(error.message);
  return (data ?? []).map(alertFromRow);
}

export async function insertAlerts(rules: Omit<AlertRule, "id" | "createdAt" | "firedAt">[]): Promise<void> {
  if (!rules.length) return;
  if (isDemo()) {
    for (const r of rules) store.alerts.push({ ...r, id: randomUUID(), firedAt: null, createdAt: new Date().toISOString() });
    return;
  }
  const db = await supabaseServer();
  const { error } = await db.from("alerts").insert(
    rules.map((r) => ({
      type: r.type,
      symbol: r.symbol,
      level: r.level,
      time: r.time,
      date: r.date,
      plan_id: r.planId,
      note: r.note,
      channel: r.channel,
    })),
  );
  if (error) throw new Error(error.message);
}

export async function deleteAlert(id: string): Promise<void> {
  if (isDemo()) {
    store.alerts = store.alerts.filter((a) => a.id !== id);
    return;
  }
  const db = await supabaseServer();
  const { error } = await db.from("alerts").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string }): Promise<void> {
  if (isDemo()) return;
  const db = await supabaseServer();
  const { error } = await db.from("push_subscriptions").upsert(sub, { onConflict: "endpoint" });
  if (error) throw new Error(error.message);
}

/** Approvals, orders and switches: kept permanently. */
export async function audit(userId: string, action: string, detail: unknown): Promise<void> {
  if (isDemo()) {
    store.audit.push({ at: new Date().toISOString(), action, detail });
    return;
  }
  const { error } = await supabaseAdmin().from("audit_log").insert({ user_id: userId, action, detail });
  if (error) throw new Error(error.message);
}

export async function auditCountSince(userId: string, action: string, sinceIso: string): Promise<number> {
  if (isDemo()) return store.audit.filter((a) => a.action === action && a.at >= sinceIso).length;
  const { count, error } = await supabaseAdmin()
    .from("audit_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("action", action)
    .gte("at", sinceIso);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export type TwoStep = { demo: boolean; enrolledAt: string | null; verifiedSession: boolean };

/** Whether an authenticator app is set up, and whether this session was signed in with it. */
export async function twoStepStatus(): Promise<TwoStep> {
  if (isDemo()) return { demo: true, enrolledAt: null, verifiedSession: false };
  const db = await supabaseServer();
  const [{ data: list }, { data: aal }] = await Promise.all([db.auth.mfa.listFactors(), db.auth.mfa.getAuthenticatorAssuranceLevel()]);
  const factor = list?.totp.find((f) => f.status === "verified") ?? null;
  return { demo: false, enrolledAt: factor?.created_at ?? null, verifiedSession: aal?.currentLevel === "aal2" };
}
