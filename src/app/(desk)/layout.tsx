import Link from "next/link";
import { Suspense } from "react";
import { BottomNav, BottomNavFor, SideNav, SideNavFor } from "@/components/nav";
import { isDemo } from "@/lib/data";
import { LiveBanner } from "@/components/live-banner";
import { CalendarSync } from "@/components/calendar-sync";
import { WatchdogBanner } from "@/components/watchdog-banner";

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={<SideNavFor path="" />}>
        <SideNav />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={null}>
          <LiveBanner />
        </Suspense>
        <Suspense fallback={null}>
          <WatchdogBanner />
        </Suspense>
        <Suspense fallback={null}>
          <CalendarSync />
        </Suspense>
        {isDemo() && (
          <div role="note" className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-xs text-warn">
            Demo mode: sample trades, not a real account. Add Supabase settings to use your own data (see README).
          </div>
        )}
        <div className="flex justify-end gap-4 px-4 pt-3 text-xs text-muted md:hidden">
          <Link href="/watchlist">Watchlist</Link>
          <Link href="/review">Review</Link>
          <Link href="/alerts">Alerts</Link>
          <Link href="/settings">Settings</Link>
        </div>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-10">{children}</main>
        <footer className="px-4 pb-24 text-center text-xs text-muted md:pb-6">
          Not financial advice. Paper trading by default. Every order needs an explicit yes.
        </footer>
      </div>
      <Suspense fallback={<BottomNavFor path="" />}>
        <BottomNav />
      </Suspense>
    </div>
  );
}
