import "server-only";
import { supabaseAdmin } from "../supabase/admin";
import { supabaseServer } from "../supabase/server";
import { encryptFor } from "../member-secret";
import { currentUserId, signedInUserId } from "./desk";
import { isDemo } from "./index";

export type MemberMt5State = "none" | "waiting" | "starting" | "running" | "full" | "failed";
export type Member = {
  userId: string;
  email: string;
  active: boolean;
  createdAt: string;
  mt5Login: string | null;
  mt5Server: string | null;
  mt5SavedAt: string | null;
  mt5State: MemberMt5State;
  mt5Note: string;
  mt5CheckedAt: string | null;
};

const COLUMNS = "user_id, email, active, created_at, mt5_login, mt5_server, mt5_saved_at, mt5_state, mt5_note, mt5_checked_at";
const [FIRST_PORT, LAST_PORT] = [18820, 18899];

const fromRow = (r: Record<string, unknown>): Member => ({
  userId: String(r.user_id), email: String(r.email), active: Boolean(r.active), createdAt: String(r.created_at), mt5Login: (r.mt5_login as string) ?? null,
  mt5Server: (r.mt5_server as string) ?? null, mt5SavedAt: (r.mt5_saved_at as string) ?? null, mt5State: r.mt5_state as MemberMt5State,
  mt5Note: String(r.mt5_note ?? ""), mt5CheckedAt: (r.mt5_checked_at as string) ?? null,
});

function demoMembers(): Member[] {
  const at = new Date().toISOString();
  const base = { active: true, createdAt: at, mt5Login: "12345678", mt5Server: "Sample-MT5Trial", mt5SavedAt: at, mt5Note: "", mt5CheckedAt: at };
  return [
    { ...base, userId: "demo-1", email: "asha@example.com", mt5State: "running" },
    { ...base, userId: "demo-2", email: "ravi@example.com", mt5State: "none", mt5Login: null, mt5Server: null, mt5SavedAt: null, mt5CheckedAt: null },
  ];
}

/** Everyone the owner has added. */
export async function listMembers(): Promise<Member[]> {
  if (isDemo()) return demoMembers();
  await currentUserId();
  const { data, error } = await supabaseAdmin().from("members").select(COLUMNS).order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []).map(fromRow);
}

/** A one-time link that lets this person choose a password. Supabase sends no email: the owner passes the link on. */
async function passwordLink(email: string): Promise<{ userId: string; link: string }> {
  const admin = supabaseAdmin().auth.admin;
  let r = await admin.generateLink({ type: "invite", email });
  if (r.error?.code === "email_exists" || r.error?.code === "user_already_exists") r = await admin.generateLink({ type: "recovery", email });
  if (r.error) throw new Error(r.error.message);
  const { user, properties } = r.data;
  if (!user || !properties) throw new Error("Supabase gave no link.");
  const app = (process.env.APP_URL ?? "").replace(/\/$/, "");
  return { userId: user.id, link: `${app}/join?type=${properties.verification_type}#${properties.hashed_token}` };
}

/** Adds a person, or lets a removed one back in, and returns their link. */
export async function addMember(email: string): Promise<string> {
  const owner = await currentUserId();
  if (email === process.env.ALLOWED_EMAIL?.trim().toLowerCase()) throw new Error("That is your own sign-in email.");
  const db = supabaseAdmin();
  const { userId, link } = await passwordLink(email);
  if (userId === owner) throw new Error("That is your own account.");
  const { data, error } = await db.from("members").select("user_id, port");
  if (error) throw new Error(error.message);
  if (data.some((m) => m.user_id === userId)) {
    const up = await db.from("members").update({ active: true, email }).eq("user_id", userId);
    if (up.error) throw new Error(up.error.message);
  } else {
    const taken = new Set(data.map((m) => m.port));
    let port = FIRST_PORT;
    while (taken.has(port)) port++;
    if (port > LAST_PORT) throw new Error("There is no room for more people.");
    const ins = await db.from("members").insert({ user_id: userId, email, port });
    if (ins.error) throw new Error(ins.error.message);
  }
  const unban = await db.auth.admin.updateUserById(userId, { ban_duration: "none" });
  if (unban.error) throw new Error(unban.error.message);
  return link;
}

/** Ends a person's access at once and deletes their saved MT5 password. Their trade history stays. */
export async function removeMember(userId: string): Promise<void> {
  await currentUserId();
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("members")
    .update({ active: false, mt5_login: null, mt5_server: null, mt5_secret: null, mt5_saved_at: null, mt5_state: "none", mt5_note: "" })
    .eq("user_id", userId)
    .select("user_id");
  if (error) throw new Error(error.message);
  if (!data.length) throw new Error("That person is not on the list.");
  for (const t of ["gold_state", "btc_state"]) {
    const off = await db.from(t).update({ mt5_on: false }).eq("user_id", userId);
    if (off.error) throw new Error(off.error.message);
  }
  const ban = await db.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
  if (ban.error) throw new Error(ban.error.message);
}

/** The signed-in member's own row. */
export async function myMembership(): Promise<Member | null> {
  if (isDemo()) return demoMembers()[0];
  const userId = await signedInUserId();
  const { data, error } = await (await supabaseServer()).from("members").select(COLUMNS).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? fromRow(data) : null;
}

/** Saves the member's own MT5 demo account; the users service starts it. */
export async function saveMyMt5(login: string, password: string, server: string): Promise<void> {
  if (isDemo()) return;
  const me = await myMembership();
  if (!me) throw new Error("Your MT5 account is set on the server, not here.");
  const db = supabaseAdmin();
  if (me.mt5Login && me.mt5Login !== login) {
    // The open trades live on the old account: leaving it would lose track of them.
    for (const t of ["gold_mt5_trades", "btc_mt5_trades"]) {
      const { count, error } = await db.from(t).select("id", { count: "exact", head: true }).eq("user_id", me.userId).eq("status", "open");
      if (error) throw new Error(error.message);
      if (count) throw new Error("You have open trades on the current account. Close them on the account pages first.");
    }
  }
  const { data, error } = await db
    .from("members")
    .update({
      mt5_login: login, mt5_server: server, mt5_secret: await encryptFor(me.userId, password), mt5_saved_at: new Date().toISOString(),
      mt5_state: "waiting", mt5_note: "",
    })
    .eq("user_id", me.userId)
    .eq("active", true)
    .select("user_id");
  if (error) throw new Error(error.message);
  if (!data.length) throw new Error("Your access has ended.");
}
