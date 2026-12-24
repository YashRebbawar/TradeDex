"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser, supabaseBrowserConfigured } from "@/lib/supabase/browser";

const TABLES = ["trades", "orders", "alerts", "worker_state", "watchdog_events"];
const MIN_GAP_MS = 3_000;
const FALLBACK_MS = 60_000;

/**
 * Keeps a page current: when the worker writes a fill, a trade, an order or an alert,
 * Supabase Realtime tells the browser and the page reloads its data (no full page load).
 * A visible tab also reloads its data once a minute, in case the live connection dropped without saying so.
 */
export function LiveRefresh({ tables = TABLES }: { tables?: string[] }) {
  const router = useRouter();
  const key = tables.join(",");
  // The public Supabase settings are built into the page, so server and browser agree on this.
  const [state, setState] = useState<"off" | "connecting" | "live">(() => (supabaseBrowserConfigured() ? "connecting" : "off"));
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const db = supabaseBrowser();
    if (!db) return;
    const refresh = () => {
      if (timer.current) return;
      const wait = Math.max(0, last.current + MIN_GAP_MS - Date.now());
      timer.current = setTimeout(() => {
        timer.current = null;
        if (document.visibilityState !== "visible") return;
        last.current = Date.now();
        router.refresh();
      }, wait);
    };
    let stopped = false;
    let channel: ReturnType<typeof db.channel> | null = null;
    const start = async () => {
      // The session loads from the cookie asynchronously. A channel that joins before it does is anonymous for good,
      // and row-level security then hides every change from it while it still reports "subscribed".
      await db.realtime.setAuth();
      if (stopped) return;
      let c = db.channel(`desk-${key}`);
      for (const table of key.split(",")) c = c.on("postgres_changes", { event: "*", schema: "public", table }, refresh);
      channel = c;
      c.subscribe((status: string) => {
        if (stopped) return;
        setState(status === "SUBSCRIBED" ? "live" : status === "CLOSED" ? "off" : "connecting");
        if (status === "SUBSCRIBED") refresh(); // what changed while it was connecting or reconnecting
      });
    };
    void start();
    // Catch up after the tab was hidden, when changes may have been missed.
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    const fallback = setInterval(onVisible, FALLBACK_MS);
    return () => {
      stopped = true;
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", onVisible);
      if (timer.current) clearTimeout(timer.current);
      if (channel) void db.removeChannel(channel);
    };
  }, [router, key]);

  if (state === "off") return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted" title="Updates appear here as the worker records them">
      <span className={`h-1.5 w-1.5 rounded-full ${state === "live" ? "bg-gain" : "bg-warn"}`} aria-hidden />
      {state === "live" ? "Live" : "Connecting…"}
    </span>
  );
}
