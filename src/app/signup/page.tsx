import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { Icon } from "@/components/icons";
import { SpotlightTracker } from "@/components/theme";
import { signupMode } from "@/lib/data/signup";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Create an account" };

export default function SignupPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <SpotlightTracker />
      <span className="grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-accent to-accent-2 text-white shadow-[0_10px_34px_-8px_var(--t-accent)]">
        <Icon name="night" className="size-6" />
      </span>
      <h1 className="text-gradient mt-6 pb-1 font-display text-4xl font-semibold leading-none tracking-tight">Create an account</h1>
      <p className="mb-8 mt-3 text-sm text-muted">Gold and Bitcoin signals, traded on your own MT5 demo account. Demo money only.</p>
      <div className="glass spotlight rounded-2xl p-5">
        <Suspense fallback={<div className="h-56" />}>
          <Form />
        </Suspense>
      </div>
      <p className="mt-6 text-sm text-muted">Already have an account? <Link href="/login" className="text-accent underline">Sign in</Link></p>
    </main>
  );
}

async function Form() {
  await connection();
  const mode = await signupMode().catch(() => "off" as const);
  return mode === "off" ? <p className="text-sm">New accounts are closed right now.</p> : <SignupForm approval={mode === "ask"} />;
}
