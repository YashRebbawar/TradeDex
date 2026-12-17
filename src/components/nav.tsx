"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = { href: string; label: string; phase?: string };

// The nine pages from the plan, in the order a trading day uses them.
// Pages from later phases are listed but not linked yet.
export const PAGES: Item[] = [
  { href: "/", label: "Today" },
  { href: "/scanner", label: "Scanner", phase: "Phase 3" },
  { href: "/watchlist", label: "Watchlist", phase: "Phase 3" },
  { href: "/plan", label: "Planner" },
  { href: "/orders", label: "Order desk" },
  { href: "/journal", label: "Journal" },
  { href: "/review", label: "Review" },
  { href: "/alerts", label: "Alerts" },
  { href: "/settings", label: "Settings" },
];

function active(path: string, href: string) {
  return href === "/" ? path === "/" : path.startsWith(href);
}

export function SideNav() {
  return <SideNavFor path={usePathname()} />;
}

/** The menu without reading the URL: the fallback while a dynamic route resolves. */
export function SideNavFor({ path }: { path: string }) {
  return (
    <nav aria-label="Pages" className="hidden md:flex w-52 shrink-0 flex-col gap-0.5 border-r border-line p-3 sticky top-0 h-dvh">
      <div className="px-2 pb-4 pt-1 text-sm font-semibold tracking-wide">Day Trading Desk</div>
      {PAGES.map((p) =>
        p.phase ? (
          <span key={p.href} className="flex items-center justify-between rounded-md px-2 py-1.5 text-sm text-muted/60">
            {p.label}
            <span className="text-[10px] uppercase tracking-wide">{p.phase}</span>
          </span>
        ) : (
          <Link
            key={p.href}
            href={p.href}
            aria-current={active(path, p.href) ? "page" : undefined}
            className="rounded-md px-2 py-1.5 text-sm text-muted hover:bg-panel-2 hover:text-ink aria-[current=page]:bg-panel-2 aria-[current=page]:text-ink"
          >
            {p.label}
          </Link>
        ),
      )}
      <form action="/auth/signout" method="post" className="mt-auto">
        <button className="w-full rounded-md px-2 py-1.5 text-left text-sm text-muted hover:text-ink">Sign out</button>
      </form>
    </nav>
  );
}

export function BottomNav() {
  return <BottomNavFor path={usePathname()} />;
}

export function BottomNavFor({ path }: { path: string }) {
  const items = PAGES.filter((p) => ["/", "/plan", "/orders", "/journal", "/review"].includes(p.href));
  return (
    <nav
      aria-label="Pages"
      className="md:hidden fixed inset-x-0 bottom-0 z-10 grid border-t border-line bg-panel/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
      style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}
    >
      {items.map((p) => (
        <Link
          key={p.href}
          href={p.href}
          aria-current={active(path, p.href) ? "page" : undefined}
          className="py-3 text-center text-xs text-muted aria-[current=page]:text-ink aria-[current=page]:font-semibold"
        >
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
