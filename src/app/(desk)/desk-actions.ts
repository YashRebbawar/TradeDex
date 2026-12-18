"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { broker } from "@/lib/broker";
import { deleteAlert, insertAlerts, NotSignedIn, currentUserId, savePushSubscription, setPlanStatus } from "@/lib/data/desk";
import {
  approveTicket,
  createCancelTicket,
  createEntryTicket,
  createFlattenTicket,
  rejectTicket,
  type Outcome,
} from "@/lib/desk/tickets";
import { zonedParts } from "@/lib/market-clock";
import { runReplay } from "@/lib/desk/replay-run";

const symbol = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z.\-]{0,9}$/, "Use a US stock or ETF ticker");
const price = z.coerce.number().positive().max(1_000_000);
const maybe = z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), price.nullable());
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const PlanForm = z.object({
  symbol,
  setup: z.string().min(1).max(60),
  orHigh: maybe,
  orLow: maybe,
  entry: price,
  entryType: z.enum(["stop_limit", "limit"]),
  stopRule: z.enum(["range-midpoint", "range-low", "price", "percent", "atr"]),
  stopPrice: maybe,
  stopPercent: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive().max(50).nullable()),
  atr: maybe,
  atrMultiple: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive().max(10).nullable()),
  targetRule: z.enum(["1R", "2R", "3R", "price"]),
  targetPrice: maybe,
  flatBy: hhmm,
  orMinutes: z.preprocess((v) => (v === "" || v == null ? 15 : v), z.coerce.number().int().refine((m) => [5, 15, 30].includes(m), "5, 15 or 30")),
  alerts: z.preprocess((v) => v === "on" || v === true, z.boolean()),
  fromPlan: z.string().uuid().optional(),
});

async function guarded(fn: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NotSignedIn) return { ok: false, message: e.message };
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

function refresh() {
  revalidatePath("/", "layout");
}

export async function sendPlanAction(_prev: Outcome | null, form: FormData): Promise<Outcome> {
  const parsed = PlanForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`).join("; ") };
  const { alerts, fromPlan, ...plan } = parsed.data;
  const out = await guarded(() => createEntryTicket(plan, alerts, new Date()));
  // The desk saved its own plan with the ticket: retire the imported one so fills match only one.
  if (out.ok && fromPlan) await setPlanStatus(fromPlan, "expired");
  if (out.ok) refresh();
  return out;
}

/** Replay odds for the plan on screen. Reads market data only. */
export async function replayAction(form: FormData) {
  try {
    await currentUserId();
  } catch (e) {
    return { ok: false as const, message: e instanceof Error ? e.message : "Sign in again." };
  }
  const parsed = PlanForm.omit({ alerts: true, fromPlan: true }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`).join("; ") };
  return runReplay(parsed.data, new Date());
}

export async function openingRangeAction(sym: string, minutes: number) {
  try {
    await currentUserId();
    const s = symbol.parse(sym);
    const m = z.number().int().min(1).max(60).parse(minutes);
    const b = broker("paper") ?? broker("live");
    if (!b) return { ok: false as const, message: "No broker keys on the server for market data." };
    const range = await b.openingRange(s, zonedParts(new Date()).date, m);
    if (!range) return { ok: false as const, message: "No bars yet for today's opening range." };
    return { ok: true as const, ...range, simulated: b.kind === "simulated" };
  } catch (e) {
    return { ok: false as const, message: e instanceof Error ? e.message : "Could not load the range." };
  }
}

const Id = z.string().uuid();

export async function approveAction(id: string): Promise<Outcome> {
  const out = await guarded(() => approveTicket(Id.parse(id), new Date()));
  refresh();
  return out;
}

export async function rejectAction(id: string): Promise<Outcome> {
  const out = await guarded(() => rejectTicket(Id.parse(id)));
  refresh();
  return out;
}

export async function flattenAction(sym: string): Promise<Outcome> {
  const out = await guarded(() => createFlattenTicket(symbol.parse(sym), new Date()));
  refresh();
  return out;
}

export async function cancelEntryAction(orderId: string): Promise<Outcome> {
  const out = await guarded(() => createCancelTicket(Id.parse(orderId), new Date()));
  refresh();
  return out;
}

const AlertForm = z
  .object({
    type: z.enum(["above", "below", "pct-move", "time", "opening-bell"]),
    symbol: z.preprocess((v) => (v === "" ? null : v), symbol.nullable()),
    level: maybe,
    pct: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().positive().max(100).nullable()),
    time: z.preprocess((v) => (v === "" ? null : v), hhmm.nullable()),
    channel: z.enum(["push", "email"]),
  })
  .refine((a) => !["above", "below"].includes(a.type) || (a.symbol && a.level), "Above and below need a symbol and a price")
  .refine((a) => a.type !== "pct-move" || (a.symbol && a.pct), "A % move needs a symbol and a percent")
  .refine((a) => a.type !== "time" || a.time, "A time alert needs a time");

export async function addAlertAction(_prev: Outcome | null, form: FormData): Promise<Outcome> {
  const parsed = AlertForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };
  const a = parsed.data;
  return guarded(async () => {
    await currentUserId();
    const nyDate = zonedParts(new Date()).date;
    const note =
      a.type === "above" ? `${a.symbol} above ${a.level}` :
      a.type === "below" ? `${a.symbol} below ${a.level}` :
      a.type === "pct-move" ? `${a.symbol} moves ${a.pct}% from yesterday's close` :
      a.type === "time" ? `It is ${a.time} ET` : "Opening bell";
    await insertAlerts([
      {
        type: a.type,
        symbol: a.symbol,
        level: a.type === "pct-move" ? a.pct : a.level,
        time: a.type === "opening-bell" ? "09:30" : a.time,
        // Price alerts last until they ring; time alerts are for today.
        date: a.type === "time" || a.type === "opening-bell" ? nyDate : null,
        planId: null,
        note,
        channel: a.channel,
      },
    ]);
    revalidatePath("/alerts");
    return { ok: true, message: "Alert added." };
  });
}

export async function deleteAlertAction(id: string): Promise<Outcome> {
  return guarded(async () => {
    await currentUserId();
    await deleteAlert(Id.parse(id));
    revalidatePath("/alerts");
    return { ok: true, message: "Deleted." };
  });
}

const Sub = z.object({ endpoint: z.string().url().max(2000), p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) });

export async function savePushAction(sub: unknown): Promise<Outcome> {
  return guarded(async () => {
    await currentUserId();
    await savePushSubscription(Sub.parse(sub));
    return { ok: true, message: "This browser will get alerts." };
  });
}
