import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingBlock, PageHeader } from "@/components/ui";
import { Planner } from "../planner";

export const metadata: Metadata = { title: "Planner" };

export default function PlanSymbolPage({ params, searchParams }: PageProps<"/plan/[symbol]">) {
  return (
    <>
      <PageHeader title="Planner" />
      <Suspense fallback={<LoadingBlock />}>
        {Promise.all([params, searchParams]).then(([{ symbol }, search]) => (
          <Planner symbol={decodeURIComponent(symbol).toUpperCase().replace(/[^A-Z.\-]/g, "").slice(0, 10)} search={search} />
        ))}
      </Suspense>
    </>
  );
}
