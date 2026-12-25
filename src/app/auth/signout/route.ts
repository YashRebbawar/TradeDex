import { supabaseConfigured, supabaseServer } from "@/lib/supabase/server";

/** Logs this browser out; other devices stay in. */
export async function POST() {
  if (supabaseConfigured()) {
    const db = await supabaseServer();
    await db.auth.signOut({ scope: "local" });
  }
  // A path only: behind the HTTPS proxy the server knows itself as localhost, which a browser cannot open.
  return new Response(null, { status: 303, headers: { location: supabaseConfigured() ? "/login" : "/" } });
}
