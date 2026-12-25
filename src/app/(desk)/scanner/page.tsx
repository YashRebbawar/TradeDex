import type { Metadata } from "next";
import { ownerOnly } from "@/lib/access";
import { Suspense } from "react";
import { connection } from "next/server";
import { LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { ScannerView } from "@/components/scanner-view";
import { ScanGatePanel } from "@/components/scan-gate";
import { isDemo } from "@/lib/data";
import { listScanRuns, listWatchlist } from "@/lib/data/scan";
import { nextEarnings } from "@/lib/data/calendars";
import { tradingDaysBack } from "@/lib/data/demo";
import { zonedParts } from "@/lib/market-clock";
import { marketData } from "@/lib/market";
import type { Quote } from "@/lib/market/types";

export const metadata: Metadata = { title: "Scanner" };

export default function ScannerPage() {
  return (
    <>
      <PageHeader title="Scanner" />
      <Suspense fallback={<LoadingBlock />}>
        <ScannerContent />
      </Suspense>
    </>
  );
}

async function ScannerContent() {
  await connection();
  await ownerOnly();
  const now = new Date();
  const today = zonedParts(now).date;
  const [runs, watch] = await Promise.all([listScanRuns(now, tradingDaysBack(today, 6)), listWatchlist()]);
  const orb = runs.find((r) => r.type === "orb" && r.tradingDate === today) ?? runs.find((r) => r.type === "orb") ?? null;
  const daily = runs.find((r) => r.type === "daily") ?? null;
  const symbols = [...new Set([...(orb?.hits ?? []), ...(daily?.hits ?? [])].map((h) => h.symbol))];
  const earnings = await nextEarnings(today, symbols).catch(() => ({}) as Record<string, string>);
  let quotes: Record<string, Quote> = {};
  let quoteError = "";
  const md = marketData();
  if (md && symbols.length) {
    try {
      quotes = await md.quotes(symbols);
    } catch (e) {
      quoteError = e instanceof Error ? e.message : "Prices could not be loaded.";
    }
  }
  const sectors = [...new Set([...(orb?.hits ?? []), ...(daily?.hits ?? [])].map((h) => h.sector))].sort();
  return (
    <div className="grid gap-4">
      {!md && <p className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">No Alpaca keys on the server: hits show without today&apos;s price, so staleness cannot be checked.</p>}
      {quoteError && <p className="text-sm text-warn">Prices: {quoteError}</p>}
      <ScannerView orb={orb} daily={daily} quotes={quotes} today={today} watch={watch.map((w) => w.symbol)} sectors={sectors} earnings={earnings} />
      <Panel title="Gate to Phase 4">
        <ScanGatePanel runs={runs} demo={isDemo()} />
      </Panel>
    </div>
  );
}
