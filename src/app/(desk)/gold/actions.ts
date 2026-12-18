"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUserId } from "@/lib/data/desk";
import { setGoldCap } from "@/lib/data/gold";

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
