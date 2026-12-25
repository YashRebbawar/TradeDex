import type { Metadata } from "next";
import { JoinForm } from "./join-form";
import { Icon } from "@/components/icons";
import { SpotlightTracker } from "@/components/theme";

export const metadata: Metadata = { title: "Set your password", referrer: "no-referrer" };

export default function JoinPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <SpotlightTracker />
      <span className="grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-accent to-accent-2 text-white shadow-[0_10px_34px_-8px_var(--t-accent)]">
        <Icon name="night" className="size-6" />
      </span>
      <h1 className="text-gradient mt-6 pb-1 font-display text-4xl font-semibold leading-none tracking-tight">Set your password</h1>
      <p className="mb-8 mt-3 text-sm text-muted">You were invited to the Day Trading Desk&apos;s gold and Bitcoin signals. Choose a password to finish.</p>
      <div className="glass spotlight rounded-2xl p-5">
        <JoinForm />
      </div>
    </main>
  );
}
