"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUserId } from "@/lib/data/desk";
import { saveMyMt5 } from "@/lib/data/members";

type Result = { ok: boolean; message: string };

// These go into MT5's start-up file, so nothing that could start a new line or setting is let through.
const Form = z.object({
  login: z.string().trim().regex(/^\d{4,12}$/, "The account number is digits only."),
  password: z.string().regex(/^[!-~]{4,64}$/, "Check the password: no spaces or special letters."),
  server: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{2,63}$/, "Copy the server name exactly, for example Exness-MT5Trial8."),
  demo: z.literal("on", "Confirm that this is a demo account."),
});

export async function saveMt5Action(_prev: Result | null, form: FormData): Promise<Result> {
  try {
    await signedInUserId();
    const f = Form.parse(Object.fromEntries(form));
    await saveMyMt5(f.login, f.password, f.server);
    revalidatePath("/connect");
    return { ok: true, message: "Saved. Your MT5 starts within a minute; the first time takes about five." };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Check the form." };
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong." };
  }
}
