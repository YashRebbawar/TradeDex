"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDesk, isDemo, setAccountMode, setTradeReviewed } from "@/lib/data";
import { audit, currentUserId } from "@/lib/data/desk";
import { liveStatus } from "@/lib/desk/tickets";
import { supabaseServer } from "@/lib/supabase/server";
import { broker } from "@/lib/broker";
import { LIVE_PHRASE } from "@/lib/weekly";

export type ActionResult = { ok: boolean; message: string };

const Review = z.object({ id: z.string().min(1).max(64), reviewed: z.boolean() });

export async function markReviewedAction(id: string, reviewed: boolean): Promise<ActionResult> {
  const p = Review.safeParse({ id, reviewed });
  if (!p.success) return { ok: false, message: "Bad request." };
  try {
    await currentUserId();
    const now = new Date();
    const t = (await getDesk(now)).trades.find((x) => x.id === p.data.id);
    if (!t) return { ok: false, message: "No such trade." };
    if (t.exitPrice === null) return { ok: false, message: "Review a trade once it is closed." };
    await setTradeReviewed(t.id, p.data.reviewed, now);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save." };
  }
  revalidatePath("/journal");
  revalidatePath("/review");
  return { ok: true, message: reviewed ? "Reviewed." : "Marked not reviewed." };
}

/**
 * Paper to live. Checked here, in order: the typed phrase, not demo mode, the live gate,
 * live keys on the server, and a session signed in with its second factor. The database
 * trigger checks the gate and the second factor again before the switch is saved.
 */
export async function goLiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  if (String(form.get("phrase") ?? "").trim() !== LIVE_PHRASE) return { ok: false, message: `Type ${LIVE_PHRASE} exactly to switch.` };
  if (isDemo()) return { ok: false, message: "Demo mode never trades live." };
  try {
    const userId = await currentUserId();
    const now = new Date();
    const desk = await getDesk(now);
    if (!desk.settings.paper) return { ok: true, message: "Already live." };
    const live = liveStatus(desk.trades, now);
    if (!live.ready) return { ok: false, message: `Live stays locked: ${live.why}.` };
    const db = await supabaseServer();
    const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") {
      return { ok: false, message: "Sign in with your second factor (TOTP) before switching to live. Enrol one first if you have none." };
    }
    await setAccountMode(false);
    await audit(userId, "live_switch_on", { phrase: LIVE_PHRASE });
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not switch." };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Live. New tickets go to your live account; each still needs its own Approve." };
}

/** Live to paper: always allowed. Open live positions keep their exits on the live account. */
export async function backToPaperAction(): Promise<ActionResult> {
  try {
    const userId = await currentUserId();
    await setAccountMode(true);
    await audit(userId, "live_switch_off", {});
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not switch." };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Back on paper." };
}

/** Settings' connection test: reads the account's buying power. Read-only. */
export async function testConnectionAction(account: "paper" | "live"): Promise<ActionResult> {
  try {
    await currentUserId();
    const b = broker(account === "live" ? "live" : "paper");
    if (!b) return { ok: false, message: `No ${account} keys on the server.` };
    const bp = await b.buyingPower();
    const at = new Date().toISOString().slice(11, 16);
    return { ok: true, message: `Connected (${b.kind}). Buying power ${bp === null ? "unknown" : `$${bp.toFixed(2)}`}, as of ${at} UTC.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not reach the broker." };
  }
}
