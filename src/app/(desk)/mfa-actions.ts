"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isDemo } from "@/lib/data";
import { audit, currentUserId } from "@/lib/data/desk";
import { supabaseServer } from "@/lib/supabase/server";

export type TotpStart = { ok: true; factorId: string; qr: string; secret: string } | { ok: false; message: string };
export type TotpResult = { ok: boolean; message: string };

const FRIENDLY = "Day Trading Desk";

/**
 * Starts adding an authenticator app: returns the QR code and the setup key for this account.
 * An earlier unfinished setup is removed first, so starting again always works.
 */
export async function startTotpAction(): Promise<TotpStart> {
  if (isDemo()) return { ok: false, message: "Demo mode has no accounts to protect." };
  const db = await supabaseServer();
  const { data: list, error: listError } = await db.auth.mfa.listFactors();
  if (listError) return { ok: false, message: listError.message };
  if (list.totp.some((f) => f.status === "verified")) return { ok: false, message: "An authenticator is already set up." };
  for (const f of list.all.filter((f) => f.factor_type === "totp" && f.status !== "verified")) {
    await db.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await db.auth.mfa.enroll({ factorType: "totp", friendlyName: FRIENDLY, issuer: FRIENDLY });
  if (error) return { ok: false, message: error.message };
  const qr = data.totp.qr_code.startsWith("data:") ? data.totp.qr_code : `data:image/svg+xml;utf8,${encodeURIComponent(data.totp.qr_code)}`;
  return { ok: true, factorId: data.id, qr, secret: data.totp.secret };
}

const verifyInput = z.object({ factorId: z.string().uuid(), code: z.string().regex(/^\d{6}$/) });

/** Confirms the setup with a code from the app. This session then counts as signed in with the second factor. */
export async function verifyTotpSetupAction(factorId: string, code: string): Promise<TotpResult> {
  const input = verifyInput.safeParse({ factorId, code: code.replace(/\s/g, "") });
  if (!input.success) return { ok: false, message: "Enter the 6-digit code from your authenticator app." };
  if (isDemo()) return { ok: false, message: "Demo mode has no accounts to protect." };
  const db = await supabaseServer();
  const { error } = await db.auth.mfa.challengeAndVerify(input.data);
  if (error) return { ok: false, message: "That code did not work. Wait for the next one and try again." };
  await audit(await currentUserId(), "totp_enrolled", { factor_id: input.data.factorId });
  revalidatePath("/settings");
  return { ok: true, message: "Two-step sign-in is on. You will be asked for a code each time you sign in." };
}
