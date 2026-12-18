"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./icons";

type Item = { href: string; label: string; icon: IconName };
type Group = { label: string | null; items: Item[] };

// The pages in the order a trading day uses them.
export const GROUPS: Group[] = [
  { label: null, items: [{ href: "/", label: "Today", icon: "today" }] },
  {
    label: "Prepare",
    items: [
      { href: "/scanner", label: "Scanner", icon: "scanner" },
      { href: "/watchlist", label: "Watchlist", icon: "watchlist" },
    ],
  },
  {
    label: "Trade",
    items: [
      { href: "/plan", label: "Planner", icon: "planner" },
      { href: "/orders", label: "Order desk", icon: "orders" },
    ],
  },
  {
    label: "Look back",
    items: [
      { href: "/journal", label: "Journal", icon: "journal" },
      { href: "/review", label: "Review", icon: "review" },
    ],
  },
];
const UTILITY: Item[] = [
  { href: "/alerts", label: "Alerts", icon: "alerts" },
  { href: "/settings", label: "Settings", icon: "settings" },
];
export const PAGES: Item[] = [...GROUPS.flatMap((g) => g.items), ...UTILITY];

function active(path: string, href: string) {
  return href === "/" ? path === "/" : path.startsWith(href);
}

export function SideNav() {
  return <SideNavFor path={usePathname()} />;
}

function NavLink({ item, path }: { item: Item; path: string }) {
  return (
    <Link
      href={item.href}
      aria-current={active(path, item.href) ? "page" : undefined}
      className="group relative flex items-center gap-3 rounded-[10px] px-3 py-2 text-sm text-muted transition-colors hover:bg-panel-2/70 hover:text-ink aria-[current=page]:bg-panel-2 aria-[current=page]:text-ink"
    >
      <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-accent opacity-0 group-aria-[current=page]:opacity-100" aria-hidden />
      <Icon name={item.icon} className="size-[18px] shrink-0 opacity-80 group-aria-[current=page]:text-accent group-aria-[current=page]:opacity-100" />
      {item.label}
    </Link>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-lg">
      <span className="grid size-8 place-items-center rounded-[10px] bg-accent/15 text-accent ring-1 ring-accent/30">
        <Icon name="night" className="size-[18px]" />
      </span>
      <span className="leading-tight">
        <span className="block font-display text-[15px] font-semibold tracking-tight">Day Trading Desk</span>
        {!compact && <span className="block text-[11px] text-muted">US session, from India</span>}
      </span>
    </Link>
  );
}

/** The menu without reading the URL: the fallback while a dynamic route resolves. */
export function SideNavFor({ path }: { path: string }) {
  return (
    <nav aria-label="Pages" className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line/70 bg-panel/40 px-3 pb-4 pt-5 backdrop-blur md:flex">
      <div className="px-2 pb-6">
        <Brand />
      </div>
      <div className="flex flex-col gap-5">
        {GROUPS.map((g) => (
          <div key={g.label ?? "home"} className="flex flex-col gap-0.5">
            {g.label && <div className="px-3 pb-1 text-xs text-muted/80">{g.label}</div>}
            {g.items.map((p) => (
              <NavLink key={p.href} item={p} path={path} />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-auto flex flex-col gap-0.5 border-t border-line/70 pt-3">
        {UTILITY.map((p) => (
          <NavLink key={p.href} item={p} path={path} />
        ))}
        <form action="/auth/signout" method="post">
          <button className="flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left text-sm text-muted transition-colors hover:bg-panel-2/70 hover:text-ink">
            <Icon name="logout" className="size-[18px] opacity-80" />
            Sign out
          </button>
        </form>
      </div>
    </nav>
  );
}

export function BottomNav() {
  return <BottomNavFor path={usePathname()} />;
}

export function BottomNavFor({ path }: { path: string }) {
  const items = PAGES.filter((p) => ["/", "/scanner", "/plan", "/orders", "/journal"].includes(p.href));
  return (
    <nav
      aria-label="Pages"
      className="fixed inset-x-0 bottom-0 z-20 grid border-t border-line bg-panel/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}
    >
      {items.map((p) => (
        <Link
          key={p.href}
          href={p.href}
          aria-current={active(path, p.href) ? "page" : undefined}
          className="flex flex-col items-center gap-1 py-2.5 text-[11px] text-muted aria-[current=page]:text-accent"
        >
          <Icon name={p.icon} className="size-5" />
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
