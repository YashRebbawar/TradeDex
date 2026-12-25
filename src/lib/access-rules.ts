import type { SupabaseClient } from "@supabase/supabase-js";

/** Who may use the desk. The owner is ALLOWED_EMAIL and has everything; a member is a person the owner added, who has
 *  the gold and Bitcoin pages and their own MT5 demo account; anyone else has nothing, even with a Supabase login. */
export type Role = "owner" | "member";

export async function roleOf(db: SupabaseClient, claims: { sub?: string; email?: string } | null | undefined): Promise<Role | null> {
  if (!claims?.sub) return null;
  const owner = process.env.ALLOWED_EMAIL?.trim().toLowerCase();
  if (owner && claims.email?.toLowerCase() === owner) return "owner";
  const { data } = await db.from("members").select("active").eq("user_id", claims.sub).maybeSingle();
  return data?.active === true ? "member" : null;
}

const MEMBER_PATHS = ["/gold", "/gold-account", "/btc", "/btc-account", "/mt5/candles", "/connect"];
/** Where the app opens for a member: a new one is asked for their MT5 first. */
export async function memberHome(db: SupabaseClient, userId: string | undefined): Promise<"/gold" | "/connect"> {
  const { data } = await db.from("members").select("mt5_saved_at").eq("user_id", userId ?? "").maybeSingle();
  return data?.mt5_saved_at ? "/gold" : "/connect";
}

export const memberMayOpen = (path: string) => MEMBER_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
