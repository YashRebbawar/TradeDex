import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isDemo } from "./data";
import { supabaseServer } from "./supabase/server";
import { roleOf, type Role } from "./access-rules";

export type Access = { userId: string; role: Role };

/** The signed-in person and what they may use, or null. Checked once per request. */
export const getAccess = cache(async (): Promise<Access | null> => {
  await connection();
  // DESK_DEMO_ROLE=member shows a member's pages in demo mode.
  if (isDemo()) return { userId: "demo", role: process.env.DESK_DEMO_ROLE === "member" ? "member" : "owner" };
  const db = await supabaseServer();
  const { data } = await db.auth.getClaims();
  const role = await roleOf(db, data?.claims);
  if (!role) return null;
  // A second factor, once enrolled, is required.
  const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") return null;
  return { userId: data!.claims.sub, role };
});

/** At the top of every stock page: the proxy checks the address, but a redirect inside the app can pass it by. */
export async function ownerOnly(): Promise<void> {
  const access = await getAccess();
  if (access?.role !== "owner") redirect(access ? "/gold" : "/login");
}

/** When the signed-in member connected their MT5; null for the owner. */
export async function memberSince(): Promise<string | null> {
  const access = await getAccess();
  if (access?.role !== "member" || isDemo()) return null;
  const db = await supabaseServer();
  const { data } = await db.from("members").select("mt5_saved_at").eq("user_id", access.userId).maybeSingle();
  return data?.mt5_saved_at ?? null;
}

export const isMember = async () => (await getAccess())?.role === "member";
