import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
      <h1 className="mb-1 text-xl font-semibold">Day Trading Desk</h1>
      <p className="mb-6 text-sm text-muted">Private. Sign in to continue.</p>
      <Suspense fallback={<div className="h-48" />}>
        {searchParams.then((sp) => (
          <LoginForm startAtMfa={sp.step === "mfa"} />
        ))}
      </Suspense>
    </main>
  );
}
