import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingBlock, PageHeader } from "@/components/ui";
import { Planner } from "../planner";

export const metadata: Metadata = { title: "Planner" };

export default function PlanSymbolPage({ params }: PageProps<"/plan/[symbol]">) {
  return (
    <>
      <PageHeader title="Planner" />
      <Suspense fallback={<LoadingBlock />}>
        {params.then(({ symbol }) => (
          <Planner symbol={decodeURIComponent(symbol).toUpperCase().replace(/[^A-Z.\-]/g, "").slice(0, 10)} />
        ))}
      </Suspense>
    </>
  );
}
