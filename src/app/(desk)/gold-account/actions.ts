"use server";

import { revalidatePath } from "next/cache";
import { signedInUserId } from "@/lib/data/desk";
import { getMt5, setMt5 } from "@/lib/data/gold";

type Result = { ok: boolean; message: string };

const FRESH_MS = 5 * 60_000;

/** Turns automatic MT5 demo trading on or off. On needs the worker to have seen a connected demo account in the last 5 minutes. */
export async function setMt5OnAction(on: boolean): Promise<Result> {
  try {
    await signedInUserId();
    if (on) {
      const { status } = await getMt5(new Date());
      if (!status || status.error || !status.connected) return { ok: false, message: "MT5 is not connected yet: see the status above." };
      if (!status.demo) return { ok: false, message: "This is not a demo account. The desk only trades MT5 demo accounts." };
      if (Date.now() - new Date(status.at).getTime() > FRESH_MS) return { ok: false, message: "The worker has not checked MT5 in the last 5 minutes. Try again shortly." };
    }
    await setMt5({ on });
    revalidatePath("/gold-account");
    return {
      ok: true,
      message: on
        ? "On. Each new 5-minute gold signal will be placed on the demo account within a minute."
        : "Off. No new trades; open trades keep their stop and target and are still followed.",
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/** Closes every desk trade on the demo account at the next worker pass and turns automatic trading off. */
export async function closeAllMt5Action(): Promise<Result> {
  try {
    await signedInUserId();
    await setMt5({ closeAll: true });
    revalidatePath("/gold-account");
    return { ok: true, message: "Closing: the worker closes the desk's open trades within a minute and turns automatic trading off." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}
