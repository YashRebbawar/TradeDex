"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isDemo } from "@/lib/data";
import { audit, currentUserId } from "@/lib/data/desk";
import { addMember, approveMember, declineMember, removeMember, setSignups } from "@/lib/data/members";

export type UserResult = { ok: boolean; message: string; link?: string; email?: string };

/** Adds a person by email, or makes a new link for someone already on the list. */
export async function addUserAction(_prev: UserResult | null, form: FormData): Promise<UserResult> {
  try {
    const me = await currentUserId();
    if (isDemo()) return { ok: false, message: "Not in demo mode." };
    const email = z.email("Enter an email address").max(200).parse(String(form.get("email") ?? "").trim().toLowerCase());
    const link = await addMember(email);
    await audit(me, "user_added", { email });
    revalidatePath("/settings");
    return { ok: true, message: "Send this link to them. It works once, for about an hour.", link, email };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Check the email." };
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

export async function removeUserAction(userId: string): Promise<UserResult> {
  try {
    const me = await currentUserId();
    if (isDemo()) return { ok: false, message: "Not in demo mode." };
    await removeMember(z.string().uuid().parse(userId));
    await audit(me, "user_removed", { user_id: userId });
    revalidatePath("/settings");
    return { ok: true, message: "Removed. Their MT5 is signed out within a minute." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

/** The owner's answer to someone who signed up. */
export async function answerSignupAction(userId: string, yes: boolean): Promise<UserResult> {
  try {
    const me = await currentUserId();
    if (isDemo()) return { ok: false, message: "Not in demo mode." };
    const id = z.string().uuid().parse(userId);
    await (yes === true ? approveMember(id) : declineMember(id));
    await audit(me, yes === true ? "user_approved" : "user_declined", { user_id: id });
    revalidatePath("/settings");
    return { ok: true, message: yes === true ? "Approved." : "Declined." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}

export async function setSignupsAction(mode: string): Promise<UserResult> {
  try {
    const me = await currentUserId();
    if (isDemo()) return { ok: false, message: "Not in demo mode." };
    const signups = z.enum(["ask", "open", "off"]).parse(mode);
    await setSignups(signups);
    await audit(me, "signups_set", { signups });
    revalidatePath("/settings");
    return { ok: true, message: "Saved." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}
