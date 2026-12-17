import { connection } from "next/server";
import { plannerContext } from "@/lib/desk/tickets";
import { PlannerForm } from "@/components/planner-form";

export async function Planner({ symbol }: { symbol: string }) {
  await connection();
  const { desk, day, brokerKind } = await plannerContext(new Date());
  return (
    <>
      {!brokerKind && (
        <p className="mb-4 rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">
          No Alpaca paper keys on the server: you can plan, but tickets cannot be sent and the range cannot be loaded.
        </p>
      )}
      <PlannerForm initialSymbol={symbol} settings={desk.settings} day={day} brokerKind={brokerKind} />
    </>
  );
}
