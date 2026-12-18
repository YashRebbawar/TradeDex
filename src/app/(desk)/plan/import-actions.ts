"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDesk } from "@/lib/data";
import { audit, currentUserId, insertPlan, NotSignedIn } from "@/lib/data/desk";
import { parseSkillPlan } from "@/lib/desk/skill-plan";
import { zonedParts } from "@/lib/market-clock";

export type ImportState = { ok: false; message: string } | null;

/**
 * Saves a trader/plan.json from the trader-exit skill as a waiting plan, so a trade placed with the
 * skills picks up its setup, stop and target in the Journal. Sends nothing to the broker.
 * Then opens the Planner filled in with it, in case you want the desk to send the ticket instead.
 */
export async function importSkillPlanAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const text = String(form.get("plan") ?? "");
  if (text.length > 20_000) return { ok: false, message: "That file is too big to be a plan." };
  let id: string;
  let q: URLSearchParams;
  let sym: string;
  try {
    const userId = await currentUserId();
    const now = new Date();
    const desk = await getDesk(now);
    const r = parseSkillPlan(text, zonedParts(now).date, desk.settings.flatBy);
    if (!r.ok) return r;
    const p = r.plan;
    id = await insertPlan({ ...p, status: "waiting", replay: null });
    await audit(userId, "plan_imported", { planId: id, symbol: p.symbol, date: p.date, from: "trader-exit" });
    sym = p.symbol;
    q = new URLSearchParams({ setup: p.setup, entry: String(p.entry), stop: String(p.stop), target: String(p.target), flatBy: p.flatBy, fromPlan: id });
    if (p.orHigh != null && p.orLow != null) {
      q.set("orHigh", String(p.orHigh));
      q.set("orLow", String(p.orLow));
    }
  } catch (e) {
    if (e instanceof NotSignedIn) return { ok: false, message: e.message };
    return { ok: false, message: e instanceof Error ? e.message : "Could not save the plan." };
  }
  revalidatePath("/orders");
  redirect(`/plan/${encodeURIComponent(sym)}?${q.toString()}&imported=1`);
}
