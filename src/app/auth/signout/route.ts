import { NextResponse } from "next/server";
import { supabaseConfigured, supabaseServer } from "@/lib/supabase/server";

export async function POST(request: Request) {
  if (supabaseConfigured()) {
    const db = await supabaseServer();
    await db.auth.signOut();
  }
  return NextResponse.redirect(new URL(supabaseConfigured() ? "/login" : "/", request.url), { status: 303 });
}
