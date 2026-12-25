"use server";

import { revalidatePath } from "next/cache";
import { signedInUserId } from "@/lib/data/desk";
import { getBtc, setBtc } from "@/lib/data/btc";
import { BTC_TIMEFRAMES, isBtcTimeframe } from "@/lib/btc";

type Result = { ok: boolean; message: string };

const FRESH_MS = 5 * 60_000;

async function guarded(fn: () => Promise<Result>): Promise<Result> {
  try {
    await signedInUserId();
    const r = await fn();
    revalidatePath("/btc-account");
    revalidatePath("/btc");
    return r;
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/** Turns automatic Bitcoin trading on the MT5 demo account on or off. */
export async function setBtcOnAction(on: boolean): Promise<Result> {
  return guarded(async () => {
    if (on) {
      const { status } = (await getBtc(new Date())).mt5;
      if (!status || status.error || !status.connected) return { ok: false, message: "MT5 is not connected yet: see the status above." };
      if (!status.demo) return { ok: false, message: "This is not a demo account. The desk only trades MT5 demo accounts." };
      if (Date.now() - new Date(status.at).getTime() > FRESH_MS) return { ok: false, message: "The worker has not checked MT5 in the last 5 minutes. Try again shortly." };
    }
    await setBtc({ on });
    return { ok: true, message: on ? "On. New Bitcoin signals on the timeframes you chose are placed on the demo account." : "Off. No new trades; open trades keep their stop and target and are still followed." };
  });
}

/** Closes the desk's Bitcoin trades at the next worker pass and turns automatic Bitcoin trading off. */
export async function closeAllBtcAction(): Promise<Result> {
  return guarded(async () => {
    await setBtc({ closeAll: true });
    return { ok: true, message: "Closing: the worker closes the open Bitcoin trades within a minute and turns automatic trading off." };
  });
}

/** Chooses which timeframes are traded; the others stay as signals. */
export async function setBtcFramesAction(frames: string[]): Promise<Result> {
  return guarded(async () => {
    if (!Array.isArray(frames) || !frames.every(isBtcTimeframe)) return { ok: false, message: "Unknown timeframe." };
    await setBtc({ frames: BTC_TIMEFRAMES.filter((f) => frames.includes(f)) });
    return { ok: true, message: "Saved. It applies from the next signal." };
  });
}
