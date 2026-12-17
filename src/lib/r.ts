// Results in R: the result divided by the money risked at the stop.
// Long trades only; v1 does not short.

export function riskPerShare(entry: number, stop: number | null): number | null {
  if (stop === null) return null;
  const risk = entry - stop;
  return risk > 0 ? risk : null;
}

export function resultUsd(entry: number, exit: number, qty: number): number {
  return round2((exit - entry) * qty);
}

export function resultR(entry: number, exit: number, stop: number | null): number | null {
  const risk = riskPerShare(entry, stop);
  if (risk === null) return null;
  return round2((exit - entry) / risk);
}

/** Unrealised result for an open trade marked at `last`. */
export function openResult(entry: number, last: number, qty: number, stop: number | null) {
  return { usd: resultUsd(entry, last, qty), r: resultR(entry, last, stop) };
}

/** Money lost if the stop fills exactly. */
export function maxLossAtStop(entry: number, stop: number | null, qty: number): number | null {
  const risk = riskPerShare(entry, stop);
  return risk === null ? null : round2(risk * qty);
}

/** Where `price` sits between stop (0) and target (1), clamped. */
export function progressBetween(price: number, stop: number, target: number): number {
  if (target === stop) return 0.5;
  return Math.min(1, Math.max(0, (price - stop) / (target - stop)));
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
