"use server";

import { redirect } from "next/navigation";
import { supabaseConfigured, supabaseServer } from "@/lib/supabase/server";

export type LoginState = { message: string; step: "password" | "mfa" };

/** Only the owner's address may sign in; sign-ups are also off in Supabase. */
function allowed(email: string) {
  const owner = process.env.ALLOWED_EMAIL?.trim().toLowerCase();
  return !owner || owner === email;
}

export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  if (!supabaseConfigured()) redirect("/");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { message: "Enter your email and password.", step: "password" };
  if (!allowed(email)) return { message: "Email or password is wrong.", step: "password" };

  const db = await supabaseServer();
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) return { message: "Email or password is wrong.", step: "password" };

  const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    return { message: "", step: "mfa" };
  }
  redirect("/");
}

export async function verifyTotp(_prev: LoginState, form: FormData): Promise<LoginState> {
  const code = String(form.get("code") ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return { message: "Enter the 6-digit code from your authenticator app.", step: "mfa" };
  const db = await supabaseServer();
  const { data: factors } = await db.auth.mfa.listFactors();
  const factor = factors?.totp.find((f) => f.status === "verified");
  if (!factor) return { message: "No authenticator is enrolled for this account.", step: "mfa" };
  const { error } = await db.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) return { message: "That code did not work. Try the next one.", step: "mfa" };
  redirect("/");
}
