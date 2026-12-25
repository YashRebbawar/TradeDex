import "server-only";
import { supabaseAdmin } from "../supabase/admin";
import { isDemo } from "./index";
import { insertMember } from "./member-row";

// Accounts people make themselves. Supabase's own sign-up stays off: this is the only way in, so the owner's choice holds.

export type SignupMode = "ask" | "open" | "off";
const A_DAY = 10; // new accounts, so nobody can fill the list or the server

export async function signupMode(): Promise<SignupMode> {
  if (isDemo()) return "ask";
  const { data, error } = await supabaseAdmin().from("desk_access").select("signups").single();
  if (error) throw new Error(error.message);
  return data.signups as SignupMode;
}

type Result = { ok: true; waiting: boolean } | { ok: false; message: string };

export async function createSignup(email: string, password: string): Promise<Result> {
  const mode = await signupMode();
  if (mode === "off") return { ok: false, message: "New accounts are closed right now." };
  // The same words whichever it is, so the form does not tell who has an account here.
  const refused: Result = { ok: false, message: "This account could not be created. If you already have one, sign in." };
  if (email === process.env.ALLOWED_EMAIL?.trim().toLowerCase()) return refused;
  const db = supabaseAdmin();
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count, error } = await db.from("members").select("user_id", { count: "exact", head: true }).eq("self_joined", true).gte("created_at", since);
  if (error) throw new Error(error.message);
  if ((count ?? 0) >= A_DAY) return { ok: false, message: "Too many new accounts today. Try again tomorrow." };
  const made = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (made.error || !made.data.user) {
    console.warn("sign-up refused", made.error?.code);
    return refused;
  }
  const id = made.data.user.id;
  try {
    await insertMember({ user_id: id, email, active: mode === "open", pending: mode === "ask", self_joined: true, told_owner: false });
  } catch (e) {
    await db.auth.admin.deleteUser(id);
    throw e;
  }
  return { ok: true, waiting: mode === "ask" };
}
