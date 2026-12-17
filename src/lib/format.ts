export function usd(n: number | null | undefined, signed = false): string {
  if (n === null || n === undefined) return "—";
  const s = Math.abs(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
  if (n < 0) return `−${s}`;
  return signed && n > 0 ? `+${s}` : s;
}

export function rMultiple(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  const s = Math.abs(n).toFixed(2);
  return n < 0 ? `−${s}R` : n > 0 ? `+${s}R` : `${s}R`;
}

export function price(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : n.toFixed(2);
}

export function pct(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : `${Math.round(n * 100)}%`;
}

export function tone(n: number | null | undefined): string {
  if (!n) return "text-muted";
  return n > 0 ? "text-gain" : "text-loss";
}

export function holdTime(from: string, to: string | null): string {
  if (!to) return "—";
  const min = Math.round((Date.parse(to) - Date.parse(from)) / 60000);
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`;
}
