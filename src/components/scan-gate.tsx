import { GATE_NAMES, scanGate } from "@/lib/scan";
import type { ScanRun } from "@/lib/types";

/** Phase 3 gate: a scan of 200 names done by 9:55 ET. */
export function ScanGatePanel({ runs, demo = false }: { runs: ScanRun[]; demo?: boolean }) {
  const g = scanGate(runs);
  // Made-up demo scans never pass the gate: only the worker's real runs count.
  const pass = g.pass && !demo;
  return (
    <div className="text-sm">
      <p>
        <span className={`font-semibold ${pass ? "text-gain" : "text-warn"}`}>{pass ? "Met" : demo ? "Not met: demo scans don't count" : "Not met yet"}</span> · the first opening-range scan of a day
        covers {GATE_NAMES} names and finishes by 9:55 ET.
      </p>
      {g.days.length > 0 ? (
        <ul className="num mt-2 grid gap-1 text-muted">
          {g.days.slice(0, 5).map((d) => (
            <li key={d.date} className="flex justify-between gap-3">
              <span>{d.date}</span>
              <span>
                {d.scanned} names · finished {d.finished ?? "—"} ET{" "}
                <span className={d.met ? "text-gain" : "text-loss"}>{d.met ? "✓" : "✕"}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-muted">No opening-range scan has run yet.</p>
      )}
    </div>
  );
}
