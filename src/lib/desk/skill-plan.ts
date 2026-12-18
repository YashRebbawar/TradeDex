import { z } from "zod";
import type { PlanRow } from "../types";

/**
 * Reads the plan the trader-exit skill writes to trader/plan.json, so a trade placed with the
 * skills on your own computer gets its setup, stop and target in the Journal.
 * The same rules as a desk plan apply: stop below entry, target above, a flat-by time.
 */

const SETUP_NAMES: Record<string, string> = { orb: "opening-range breakout", level: "level" };

const px = z.coerce.number().positive().max(1_000_000);

const SkillPlan = z.object({
  created_by: z.literal("trader-exit", { message: "this is not a plan from the trader-exit skill" }),
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z.\-]{0,9}$/, "a US stock or ETF symbol"),
  side: z.literal("buy", { message: "the desk plans long trades only" }).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD"),
  setup: z.string().trim().min(1).max(40).optional(),
  entry: px,
  stop: px,
  stop_rule: z.string().max(40).nullish(),
  stop_label: z.string().max(80).nullish(),
  target: px,
  target_r: z.coerce.number().positive().max(20).nullish(),
  flat_by: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM").optional(),
  opening_range: z.object({ high: px, low: px, minutes: z.coerce.number().int().positive().max(390).optional() }).nullish(),
});

export type ImportedPlan = Omit<PlanRow, "id" | "createdAt" | "replay" | "status">;

const DAY = 86_400_000;

/** Checks the file and turns it into a desk plan. `today` is the New York date. */
export function parseSkillPlan(raw: unknown, today: string, deskFlatBy: string): { ok: true; plan: ImportedPlan } | { ok: false; message: string } {
  let doc = raw;
  if (typeof raw === "string") {
    try {
      doc = JSON.parse(raw);
    } catch {
      return { ok: false, message: "That is not JSON. Paste the whole of trader/plan.json." };
    }
  }
  const r = SkillPlan.safeParse(doc);
  if (!r.success) return { ok: false, message: r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ") };
  const p = r.data;

  if (!(p.stop < p.entry)) return { ok: false, message: "The stop must be below the entry." };
  if (!(p.target > p.entry)) return { ok: false, message: "The target must be above the entry." };
  const or = p.opening_range ?? null;
  if (or && !(or.low < or.high)) return { ok: false, message: "The opening range low must be below its high." };

  const age = (Date.parse(today) - Date.parse(p.date)) / DAY;
  if (Number.isNaN(age)) return { ok: false, message: "date: not a real date" };
  if (age > 30) return { ok: false, message: "This plan is more than 30 days old." };
  if (age < -7) return { ok: false, message: "This plan is more than a week ahead." };

  // The desk's own rule wins when the skill's flat-by is later.
  const flatBy = p.flat_by && p.flat_by < deskFlatBy ? p.flat_by : deskFlatBy;
  const risk = p.entry - p.stop;
  return {
    ok: true,
    plan: {
      symbol: p.symbol,
      date: p.date,
      setup: SETUP_NAMES[p.setup ?? (or ? "orb" : "level")] ?? p.setup ?? "level",
      entry: p.entry,
      orHigh: or?.high ?? null,
      orLow: or?.low ?? null,
      stop: p.stop,
      stopRule: (p.stop_label || p.stop_rule || "price").slice(0, 80),
      target: p.target,
      targetR: p.target_r ?? Math.round(((p.target - p.entry) / risk) * 100) / 100,
      flatBy,
    },
  };
}
