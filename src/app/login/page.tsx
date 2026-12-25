import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoginForm } from "./login-form";
import { Icon } from "@/components/icons";
import { SessionStrip } from "@/components/session";
import { SpotlightTracker, ThemeToggle } from "@/components/theme";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <SpotlightTracker />
      <span className="grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-accent to-accent-2 text-white shadow-[0_10px_34px_-8px_var(--t-accent)]">
        <Icon name="night" className="size-6" />
      </span>
      <h1 className="text-gradient mt-6 pb-1 font-display text-5xl font-semibold leading-none tracking-tight">Day Trading Desk</h1>
      <p className="mb-8 mt-3 text-sm text-muted">Sign in to continue.</p>
      <div className="glass spotlight rounded-2xl p-5">
        <Suspense fallback={<div className="h-48" />}>
          {searchParams.then((sp) => (
            <LoginForm startAtMfa={sp.step === "mfa"} />
          ))}
        </Suspense>
      </div>
      <p className="mt-5 text-sm text-muted">New here? <Link href="/signup" className="text-accent underline">Create an account</Link></p>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <SessionStrip />
        <ThemeToggle compact />
      </div>
    </main>
  );
}
