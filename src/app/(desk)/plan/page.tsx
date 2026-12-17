import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingBlock, PageHeader } from "@/components/ui";
import { Planner } from "./planner";

export const metadata: Metadata = { title: "Planner" };

export default function PlanPage() {
  return (
    <>
      <PageHeader title="Planner" />
      <Suspense fallback={<LoadingBlock />}>
        <Planner symbol="" />
      </Suspense>
    </>
  );
}
