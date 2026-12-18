import { createBrowserClient } from "@supabase/ssr";

type Client = ReturnType<typeof createBrowserClient>;
let client: Client | null = null;

/**
 * A Supabase client in the browser, signed in with the same session cookie as the server.
 * Only the public URL and anon key reach the browser; row-level security decides what it can read.
 * Used for Realtime only: every write still goes through a server action.
 */
export const supabaseBrowserConfigured = () => Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

export function supabaseBrowser(): Client | null {
  if (typeof window === "undefined") return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return (client ??= createBrowserClient(url, key));
}
