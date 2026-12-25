"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDesk, saveSettings, updateTradeNotes } from "@/lib/data";
import { currentUserId } from "@/lib/data/desk";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const money = z.coerce.number().positive().max(10_000_000);

const SettingsForm = z
  .object({
    budget: money,
    cashBufferPct: z.coerce.number().min(0).max(100),
    maxLossPerTrade: money,
    maxDailyLoss: money,
    maxTradesPerDay: z.coerce.number().int().min(1).max(50),
    minRewardRisk: z.coerce.number().min(0.5).max(20),
    entryWindowStart: time,
    entryWindowEnd: time,
    flatBy: time,
    blocked: z
      .string()
      .max(2000)
      .transform((s) => [...new Set(s.toUpperCase().split(/[\s,]+/).filter(Boolean))]),
    timeZone: z.string().min(1).max(64),
    notifyEmail: z.union([z.literal(""), z.email()]),
    secUserAgent: z.string().max(200),
  })
  .refine((s) => s.entryWindowStart < s.entryWindowEnd, { message: "The entry window must start before it ends", path: ["entryWindowEnd"] })
  .refine((s) => s.flatBy <= "16:00" && s.flatBy >= "09:30", { message: "Flat-by must fall inside market hours", path: ["flatBy"] })
  .refine((s) => s.maxLossPerTrade <= s.maxDailyLoss, { message: "Max loss per trade cannot exceed max daily loss", path: ["maxLossPerTrade"] })
  .refine((s) => s.blocked.every((t) => /^[A-Z.\-]{1,10}$/.test(t)), { message: "Tickers are letters only", path: ["blocked"] });

export type FormState = { ok: boolean; message: string; errors?: Record<string, string> };

export async function saveSettingsAction(_prev: FormState, form: FormData): Promise<FormState> {
  const parsed = SettingsForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
    return { ok: false, message: "Check the highlighted fields.", errors };
  }
  try {
    await currentUserId();
    // The account mode is not part of this form: it changes only through the live switch.
    const { settings } = await getDesk(new Date());
    await saveSettings({ ...parsed.data, paper: settings.paper });
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save." };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved." };
}

const NotesForm = z.object({
  id: z.string().min(1).max(64),
  notes: z.string().max(5000),
  mood: z.enum(["", "calm", "confident", "anxious", "fomo", "tired", "angry"]),
});

export async function saveNotesAction(_prev: FormState, form: FormData): Promise<FormState> {
  const parsed = NotesForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: "Notes are limited to 5,000 characters." };
  try {
    await currentUserId();
    await updateTradeNotes(parsed.data.id, parsed.data.notes, parsed.data.mood || null);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save." };
  }
  revalidatePath("/journal");
  return { ok: true, message: "Saved." };
}
