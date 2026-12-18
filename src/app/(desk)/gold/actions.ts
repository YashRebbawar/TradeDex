"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUserId } from "@/lib/data/desk";
import { setGoldCap, setGoldWindows } from "@/lib/data/gold";
import { GOLD_FRAME, GOLD_TIMEFRAMES, HHMM, windowText, type GoldWindows } from "@/lib/gold-frames";

type Result = { ok: boolean; message: string };

const cap = z.coerce.number().int("Use a whole number").min(0, "At least 0").max(800, "The free plan allows 800 a day");

export async function setGoldCapAction(_prev: Result | null, form: FormData): Promise<Result> {
  try {
    await currentUserId();
    const n = cap.parse(form.get("cap"));
    await setGoldCap(n);
    revalidatePath("/gold");
    return { ok: true, message: n === 0 ? "Gold signals paused: the worker will use no credits." : `The worker will use at most ${n} credits a day.` };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Check the number." };
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

const hhmm = z.string().regex(HHMM, "Use a time like 13:30");

export async function setGoldWindowsAction(_prev: Result | null, form: FormData): Promise<Result> {
  try {
    await currentUserId();
    const w = {} as GoldWindows;
    for (const tf of GOLD_TIMEFRAMES) {
      w[tf] = { on: form.get(`${tf}-on`) === "on", from: hhmm.parse(form.get(`${tf}-from`)), to: hhmm.parse(form.get(`${tf}-to`)) };
    }
    await setGoldWindows(w);
    revalidatePath("/gold");
    const on = GOLD_TIMEFRAMES.filter((tf) => w[tf].on);
    return {
      ok: true,
      message: on.length
        ? `Saved. Signals: ${on.map((tf) => `${GOLD_FRAME[tf].label} ${windowText(w[tf])}`).join("; ")}.`
        : "Saved. Every timeframe is off: the worker still reads gold but sends no signals.",
    };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Check the times." };
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}
