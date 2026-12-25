"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./icons";
import { ThemeToggle } from "./theme";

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
      { href: "/gold", label: "Gold signals", icon: "gold" },
      { href: "/gold-account", label: "Gold account", icon: "wallet" },
      { href: "/btc", label: "Bitcoin signals", icon: "bitcoin" },
      { href: "/btc-account", label: "Bitcoin account", icon: "wallet" },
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
/** What the people the owner adds see. */
const MEMBER_GROUPS: Group[] = [
  { label: "Gold", items: [{ href: "/gold", label: "Gold signals", icon: "gold" }, { href: "/gold-account", label: "Gold account", icon: "wallet" }] },
  { label: "Bitcoin", items: [{ href: "/btc", label: "Bitcoin signals", icon: "bitcoin" }, { href: "/btc-account", label: "Bitcoin account", icon: "wallet" }] },
];
const MEMBER_UTILITY: Item[] = [{ href: "/connect", label: "My MT5", icon: "settings" }];
export const PAGES: Item[] = [...GROUPS.flatMap((g) => g.items), ...UTILITY];

function active(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function SideNav({ member }: { member: boolean }) {
  return <SideNavFor path={usePathname()} member={member} />;
}

function NavLink({ item, path }: { item: Item; path: string }) {
  return (
    <Link
      href={item.href}
      aria-current={active(path, item.href) ? "page" : undefined}
      className="group relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted transition-all hover:translate-x-0.5 hover:bg-panel-2/60 hover:text-ink aria-[current=page]:bg-gradient-to-r aria-[current=page]:from-accent/20 aria-[current=page]:to-accent/0 aria-[current=page]:text-ink"
    >
      <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-accent opacity-0 shadow-[0_0_12px_var(--t-accent)] group-aria-[current=page]:opacity-100" aria-hidden />
      <Icon name={item.icon} className="size-[18px] shrink-0 opacity-80 group-aria-[current=page]:text-accent group-aria-[current=page]:opacity-100" />
      {item.label}
    </Link>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-lg">
      <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-accent to-accent-2 text-white shadow-[0_6px_20px_-6px_var(--t-accent)]">
        <Icon name="night" className="size-[18px]" />
      </span>
      <span className="leading-tight">
        <span className={`font-display text-[15px] font-semibold tracking-tight ${compact ? "hidden sm:block" : "block"}`}>Day Trading Desk</span>
        {!compact && <span className="block text-[11px] text-muted">US session, from India</span>}
      </span>
    </Link>
  );
}

/** Log out on a phone, where the side menu is hidden. */
export function PhoneLogout() {
  return (
    <form action="/auth/signout" method="post" className="shrink-0">
      <button className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs text-ink">
        <Icon name="logout" className="size-3.5" />
        Log out
      </button>
    </form>
  );
}

/** The menu without reading the URL: the fallback while a dynamic route resolves. */
export function SideNavFor({ path, member = false }: { path: string; member?: boolean }) {
  return (
    <nav aria-label="Pages" className="glass sticky top-0 hidden h-dvh w-64 shrink-0 flex-col rounded-none border-y-0 border-l-0 px-3 pb-4 pt-5 md:flex">
      <div className="px-2 pb-6">
        <Brand />
      </div>
      <div className="flex flex-col gap-5">
        {(member ? MEMBER_GROUPS : GROUPS).map((g) => (
          <div key={g.label ?? "home"} className="flex flex-col gap-0.5">
            {g.label && <div className="px-3 pb-1 text-xs text-muted/80">{g.label}</div>}
            {g.items.map((p) => (
              <NavLink key={p.href} item={p} path={path} />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-auto flex flex-col gap-0.5 border-t border-line/70 pt-3">
        <div className="px-1 pb-2">
          <ThemeToggle />
        </div>
        {(member ? MEMBER_UTILITY : UTILITY).map((p) => (
          <NavLink key={p.href} item={p} path={path} />
        ))}
        <form action="/auth/signout" method="post">
          <button className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-muted transition-colors hover:bg-panel-2/60 hover:text-ink">
            <Icon name="logout" className="size-[18px] opacity-80" />
            Log out
          </button>
        </form>
      </div>
    </nav>
  );
}

export function BottomNav({ member }: { member: boolean }) {
  return <BottomNavFor path={usePathname()} member={member} />;
}

const SHORT: Record<string, string> = { "/gold": "Gold", "/gold-account": "Gold trades", "/btc": "Bitcoin", "/btc-account": "BTC trades" };

export function BottomNavFor({ path, member = false }: { path: string; member?: boolean }) {
  const items = member ? [...MEMBER_GROUPS.flatMap((g) => g.items), ...MEMBER_UTILITY].map((p) => ({ ...p, label: SHORT[p.href] ?? p.label })) : PAGES.filter((p) => ["/", "/scanner", "/plan", "/orders", "/journal"].includes(p.href));
  return (
    <nav
      aria-label="Pages"
      className="glass fixed inset-x-0 bottom-0 z-20 grid rounded-none border-x-0 border-b-0 bg-panel/92 pb-[env(safe-area-inset-bottom)] md:hidden"
      style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}
    >
      {items.map((p) => (
        <Link
          key={p.href}
          href={p.href}
          aria-current={active(path, p.href) ? "page" : undefined}
          className="group flex flex-col items-center gap-1 py-2.5 text-[11px] text-muted aria-[current=page]:text-accent"
        >
          <span className="grid h-7 w-12 place-items-center rounded-full transition-colors group-aria-[current=page]:bg-accent/15">
            <Icon name={p.icon} className="size-5" />
          </span>
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
