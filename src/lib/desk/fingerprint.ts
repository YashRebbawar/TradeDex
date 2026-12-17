import { createHash } from "node:crypto";
import type { Ticket } from "./risk";

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

/** SHA-256 of the ticket with sorted keys: any change to the order changes the fingerprint. */
export function fingerprint(t: Ticket): string {
  return createHash("sha256").update(JSON.stringify(canonical(t))).digest("hex");
}
