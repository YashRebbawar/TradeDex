import Link from "next/link";
import { Suspense } from "react";
import { BottomNav, BottomNavFor, Brand, PhoneLogout, SideNav, SideNavFor } from "@/components/nav";
import { SessionStrip } from "@/components/session";
import { SpotlightTracker, ThemeToggle } from "@/components/theme";
import { isDemo } from "@/lib/data";
import { LiveBanner } from "@/components/live-banner";
import { isMember } from "@/lib/access";
import { CalendarSync } from "@/components/calendar-sync";
import { WatchdogBanner } from "@/components/watchdog-banner";

async function Side() {
  return <SideNav member={await isMember()} />;
}

async function Bottom() {
  return <BottomNav member={await isMember()} />;
}

const PHONE_LINKS = [
  ["/watchlist", "Watchlist"], ["/gold", "Gold"], ["/gold-account", "Gold account"], ["/btc", "Bitcoin"],
  ["/btc-account", "Bitcoin account"], ["/review", "Review"], ["/alerts", "Alerts"], ["/settings", "Settings"],
] as const;

/** The other pages on a phone, and log out. A member's pages all fit in the bottom bar. */
async function PhoneLinks() {
  const member = await isMember();
  return (
    <div className="flex items-center gap-3 px-4 pb-2.5 text-xs text-muted md:hidden">
      <div className="flex min-w-0 flex-1 gap-4 overflow-x-auto py-1.5">
        {!member && PHONE_LINKS.map(([href, label]) => <Link key={href} href={href} className="shrink-0">{label}</Link>)}
        {isDemo() && <span className="shrink-0 text-warn">Demo data</span>}
      </div>
      <PhoneLogout />
    </div>
  );
}

async function OwnerNote() {
  return (await isMember()) ? null : "Paper trading by default. Stock orders always need your explicit yes. ";
}

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={<SideNavFor path="" />}>
        <Side />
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
        <SpotlightTracker />
        <header className="glass sticky top-0 z-10 rounded-none border-x-0 border-t-0">
          <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 md:px-8">
            <div className="md:hidden">
              <Brand compact />
            </div>
            {isDemo() ? (
              <span role="note" className="hidden items-center gap-2 rounded-full border border-warn/30 bg-warn/10 px-2.5 py-1 text-xs text-warn md:inline-flex">
                Demo mode: sample trades, not a real account
              </span>
            ) : (
              <span className="hidden md:block" />
            )}
            <div className="flex items-center gap-3">
              <SessionStrip />
              <div className="md:hidden">
                <ThemeToggle compact />
              </div>
            </div>
          </div>
          <Suspense fallback={<div className="h-10 md:hidden" />}>
            <PhoneLinks />
          </Suspense>
        </header>
        <main className="reveal mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-6 md:px-8 md:pb-12 md:pt-8">{children}</main>
        <footer className="mx-auto w-full max-w-6xl px-4 pb-24 text-xs text-muted md:px-8 md:pb-8">
          Not financial advice. <Suspense fallback={null}><OwnerNote /></Suspense>Automatic trades go to the MT5 demo account only.
        </footer>
      </div>
      <Suspense fallback={<BottomNavFor path="" />}>
        <Bottom />
      </Suspense>
    </div>
  );
}
