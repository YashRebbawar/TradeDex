"use server";

import { redirect } from "next/navigation";
import { MEMBER_HOME, roleOf } from "@/lib/access-rules";
import { supabaseConfigured, supabaseServer } from "@/lib/supabase/server";

export type LoginState = { message: string; step: "password" | "mfa" };

export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  if (!supabaseConfigured()) redirect("/");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { message: "Enter your email and password.", step: "password" };

  const db = await supabaseServer();
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) return { message: "Email or password is wrong.", step: "password" };
  // Only the owner and the people the owner added; sign-ups are also off in Supabase.
  const { data } = await db.auth.getClaims();
  const role = await roleOf(db, data?.claims);
  if (!role) {
    await db.auth.signOut({ scope: "local" });
    return { message: "Email or password is wrong.", step: "password" };
  }

  const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    return { message: "", step: "mfa" };
  }
  redirect(role === "member" ? MEMBER_HOME : "/");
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
  const { data } = await db.auth.getClaims();
  redirect((await roleOf(db, data?.claims)) === "member" ? MEMBER_HOME : "/");
}
