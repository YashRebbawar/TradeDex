"use server";

import { revalidatePath } from "next/cache";
import { sendWatchdogTest } from "@/lib/data/health";

/** Sends a test email the way the database's watchdog would. */
export async function watchdogTestAction(): Promise<{ ok: boolean; message: string }> {
  try {
    const message = await sendWatchdogTest();
    revalidatePath("/settings");
    return { ok: message.startsWith("Sent"), message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not send the test." };
  }
}
