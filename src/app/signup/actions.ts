"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createSignup } from "@/lib/data/signup";
import { supabaseConfigured, supabaseServer } from "@/lib/supabase/server";

export type SignupState = { message: string; sent: boolean };

const Form = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter an email address.").max(200)),
  password: z.string().min(10, "Use at least 10 characters.").max(72, "Use at most 72 characters."),
});

export async function signUpAction(_prev: SignupState, form: FormData): Promise<SignupState> {
  if (!supabaseConfigured()) return { message: "Not in demo mode.", sent: false };
  const parsed = Form.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { message: parsed.error.issues[0].message, sent: false };
  const { email, password } = parsed.data;
  let result;
  try {
    result = await createSignup(email, password);
  } catch (e) {
    console.error("sign-up failed", e);
    return { message: "Something went wrong. Try again in a minute.", sent: false };
  }
  if (!result.ok) return { message: result.message, sent: false };
  if (result.waiting) return { message: "", sent: true };
  const { error } = await (await supabaseServer()).auth.signInWithPassword({ email, password });
  redirect(error ? "/login" : "/connect");
}
