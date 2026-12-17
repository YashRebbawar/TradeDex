"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUserId } from "@/lib/data/desk";
import { addToWatchlist, markNewsSeen, removeFromWatchlist, updateWatchItem } from "@/lib/data/scan";

type Result = { ok: boolean; message: string };

const symbol = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z.\-]{0,9}$/, "Use a US stock or ETF ticker");
const id = z.string().uuid();

async function run(fn: () => Promise<string>): Promise<Result> {
  try {
    await currentUserId();
    const message = await fn();
    revalidatePath("/watchlist");
    revalidatePath("/scanner");
    return { ok: true, message };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Check the form." };
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

export async function addWatchAction(sym: string, setupTag: string | null, source: "scanner" | "manual"): Promise<Result> {
  return run(async () => {
    const s = symbol.parse(sym);
    await addToWatchlist(s, z.enum(["scanner", "manual"]).parse(source), setupTag ? z.string().max(60).parse(setupTag) : null);
    return `${s} is on the watchlist.`;
  });
}

export async function addWatchFormAction(_prev: Result | null, form: FormData): Promise<Result> {
  return addWatchAction(String(form.get("symbol") ?? ""), null, "manual");
}

export async function removeWatchAction(itemId: string): Promise<Result> {
  return run(async () => {
    await removeFromWatchlist(id.parse(itemId));
    return "Removed.";
  });
}

const WatchForm = z.object({
  id,
  nextEarnings: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
  note: z.string().max(500),
});

export async function updateWatchAction(_prev: Result | null, form: FormData): Promise<Result> {
  return run(async () => {
    const f = WatchForm.parse(Object.fromEntries(form));
    await updateWatchItem(f.id, f.nextEarnings, f.note.trim());
    return "Saved.";
  });
}

export async function markSeenAction(ids: string[]): Promise<Result> {
  return run(async () => {
    await markNewsSeen(z.array(z.string().min(1).max(100)).max(300).parse(ids));
    return "Marked as read.";
  });
}
