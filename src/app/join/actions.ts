"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { roleOf } from "@/lib/access-rules";
import { supabaseConfigured, supabaseServer } from "@/lib/supabase/server";

/** `verified`: the link was used up by this form already, and only the password still has to be accepted. */
export type JoinState = { message: string; verified: boolean };

const Form = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/, "This link is not complete. Open it again from the message."),
    type: z.enum(["invite", "recovery"], "This link is not complete. Open it again from the message."),
    password: z.string().min(10, "Use at least 10 characters.").max(72, "Use at most 72 characters."),
    again: z.string(),
  })
  .refine((f) => f.password === f.again, "The two passwords are different.");

export async function joinAction(prev: JoinState, form: FormData): Promise<JoinState> {
  if (!supabaseConfigured()) redirect("/");
  const parsed = Form.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ...prev, message: parsed.error.issues[0].message };
  const { token, type, password } = parsed.data;
  const db = await supabaseServer();
  if (!prev.verified) {
    // Always the link first, never a session already in this browser: that could be someone else's.
    const { error } = await db.auth.verifyOtp({ token_hash: token, type });
    if (error) return { message: "This link has expired or was already used. Ask for a new one.", verified: false };
  }
  const { data } = await db.auth.getClaims();
  if ((await roleOf(db, data?.claims)) !== "member") {
    await db.auth.signOut({ scope: "local" });
    return { message: "This account has no access. Ask the person who invited you.", verified: false };
  }
  const { error } = await db.auth.updateUser({ password });
  if (error) return { message: error.message, verified: true };
  // Anyone signed in with an earlier password is out.
  await db.auth.signOut({ scope: "others" });
  redirect("/connect");
}
