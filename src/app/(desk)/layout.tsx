import { BottomNav, SideNav } from "@/components/nav";
import { isDemo } from "@/lib/data";

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <SideNav />
      <div className="flex min-w-0 flex-1 flex-col">
        {isDemo() && (
          <div role="note" className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-xs text-warn">
            Demo mode: sample trades, not a real account. Add Supabase settings to use your own data (see README).
          </div>
        )}
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-10">{children}</main>
        <footer className="px-4 pb-24 text-center text-xs text-muted md:pb-6">
          Not financial advice. Paper trading by default. Every order needs an explicit yes.
        </footer>
      </div>
      <BottomNav />
    </div>
  );
}
