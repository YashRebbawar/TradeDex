import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "./login-form";
import { Icon } from "@/components/icons";
import { SessionStrip } from "@/components/session";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <span className="grid size-12 place-items-center rounded-2xl bg-accent/15 text-accent ring-1 ring-accent/30">
        <Icon name="night" className="size-6" />
      </span>
      <h1 className="mt-6 font-display text-4xl font-semibold leading-none tracking-tight">Day Trading Desk</h1>
      <p className="mb-8 mt-3 text-sm text-muted">Private desk for one trader. Sign in to continue.</p>
      <div className="rounded-2xl border border-line/80 bg-panel/85 p-5 shadow-[inset_0_1px_0_rgb(255_255_255/0.035)]">
        <Suspense fallback={<div className="h-48" />}>
          {searchParams.then((sp) => (
            <LoginForm startAtMfa={sp.step === "mfa"} />
          ))}
        </Suspense>
      </div>
      <div className="mt-6">
        <SessionStrip />
      </div>
    </main>
  );
}
