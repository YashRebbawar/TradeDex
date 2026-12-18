import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/data/demo";
import { entryLimit, stopFrom, targetFrom, type PlanInput } from "@/lib/desk/plan-math";
import { size } from "@/lib/desk/sizing";
import { checkEntry, checkFlatten, describe as say, type EntryTicket } from "@/lib/desk/risk";
import { buildEntry, dayState } from "@/lib/desk/build";
import { fingerprint } from "@/lib/desk/fingerprint";
import type { OrderTicket, Trade } from "@/lib/types";

const S = { ...DEFAULT_SETTINGS };
// 10:05 ET on Thursday 17 Dec 2026: inside the 09:45–11:30 window.
const IN_WINDOW = new Date("2026-12-17T15:05:00Z");
const EMPTY_DAY = { tradesToday: 0, riskUsed: 0, busySymbols: [], buyingPower: null };

const plan: PlanInput = {
  symbol: "IBIT", setup: "opening-range breakout", orHigh: 25.73, orLow: 25.41, entry: 25.75, entryType: "limit",
  stopRule: "price", stopPrice: 25.57, stopPercent: null, atr: null, atrMultiple: null, targetRule: "2R", targetPrice: null, flatBy: "15:50",
};

const ibit: EntryTicket = {
  kind: "entry", symbol: "IBIT", side: "buy", qty: 145, entryType: "limit", entry: 25.75, limitPrice: 25.75,
  stop: 25.57, target: 26.11, timeInForce: "day", paper: true, date: "2026-12-17",
};

describe("plan math", () => {
  it("derives stops from each rule", () => {
    expect(stopFrom({ ...plan, stopRule: "range-midpoint" })).toBe(25.57);
    expect(stopFrom({ ...plan, stopRule: "range-low" })).toBe(25.4);
    expect(stopFrom({ ...plan, stopRule: "percent", stopPercent: 1 })).toBe(25.49);
    expect(stopFrom({ ...plan, stopRule: "atr", atr: 0.2, atrMultiple: 1.5 })).toBe(25.45);
    expect(stopFrom({ ...plan, stopRule: "atr", atr: null })).toBeNull();
  });
  it("measures R targets from the worst-case fill", () => {
    expect(targetFrom(plan, 25.57)).toBe(26.11);
    expect(entryLimit(25.75, "stop_limit")).toBe(25.78);
    expect(targetFrom({ ...plan, entryType: "stop_limit" }, 25.57)).toBe(26.2);
  });
});

describe("sizing", () => {
  it("takes the smallest of the four limits and says which", () => {
    const s = size(25.75, 25.57, S, 0, null);
    // $50 / 0.18 = 277; $4,500 / 25.75 = 174; $150 / 0.18 = 833
    expect(s.shares).toBe(174);
    expect(s.decidedBy).toBe("budget after cash buffer");
    expect(size(25.75, 25.57, S, 140, null)).toMatchObject({ shares: 55, decidedBy: "daily loss left" });
    expect(size(25.75, 25.57, S, 0, 1000)).toMatchObject({ shares: 38, decidedBy: "buying power" });
  });
  it("gives 0 shares without a stop below entry", () => {
    expect(size(25.75, null, S, 0, null).shares).toBe(0);
    expect(size(25.75, 26, S, 0, null).shares).toBe(0);
  });
});

describe("risk check", () => {
  it("passes the plan's IBIT ticket in the window", () => {
    const v = checkEntry(ibit, S, EMPTY_DAY, IN_WINDOW);
    expect(v.reasons).toEqual([]);
    expect(v.verdict).toBe("PASS");
    expect(say(ibit)).toBe("Buy 145 IBIT limit 25.75, stop 25.57, target 26.11, max loss $26.10, paper");
  });
  it("blocks with a reason for every rule broken", () => {
    const v = checkEntry(
      { ...ibit, qty: 400, target: 25.9, date: "2026-12-16" },
      { ...S, blocked: ["IBIT"] },
      { tradesToday: 3, riskUsed: 140, busySymbols: ["IBIT"], buyingPower: 100 },
      new Date("2026-12-17T19:00:00Z"),
    );
    expect(v.verdict).toBe("BLOCK");
    expect(v.checks.filter((c) => !c.ok).map((c) => c.rule)).toEqual([
      "Ticket is for today", "Not blocked", "Reward:risk", "Max loss per trade", "Max daily loss",
      "Trades per day", "Budget", "One trade per symbol", "Entry window",
    ]);
  });
  it("blocks outside market days and live mode", () => {
    const sat = checkEntry({ ...ibit, date: "2026-12-19" }, S, EMPTY_DAY, new Date("2026-12-19T15:05:00Z"));
    expect(sat.reasons).toContain("The market is closed today");
    expect(checkEntry({ ...ibit, paper: false }, S, EMPTY_DAY, IN_WINDOW).reasons[0]).toMatch(/^Ticket is for the live account; the desk is now paper/);
    const live = { ...S, paper: false };
    expect(checkEntry({ ...ibit, paper: false }, live, EMPTY_DAY, IN_WINDOW).reasons[0]).toMatch(/^Live trading is locked/);
    expect(checkEntry(ibit, live, EMPTY_DAY, IN_WINDOW).reasons[0]).toMatch(/^Ticket is for the paper account; the desk is now live/);
    const ready = { ...EMPTY_DAY, live: { ready: true, why: "" } };
    expect(checkEntry({ ...ibit, paper: false }, live, ready, IN_WINDOW).checks.find((c) => c.rule === "Account")).toMatchObject({ ok: true, detail: "LIVE account: real money" });
  });
  it("never blocks an exit for limits, only for a missing position", () => {
    const t = { kind: "flatten" as const, symbol: "IBIT", side: "sell" as const, qty: 145, type: "market" as const, timeInForce: "day" as const, paper: true, date: "2026-12-17" };
    expect(checkFlatten(t, 145).verdict).toBe("PASS");
    expect(checkFlatten(t, null).verdict).toBe("BLOCK");
    expect(checkFlatten({ ...t, qty: 200 }, 145).verdict).toBe("BLOCK");
  });
});

describe("building and fingerprinting tickets", () => {
  it("builds a sized, checked ticket from a plan", () => {
    const b = buildEntry(plan, S, EMPTY_DAY, IN_WINDOW);
    expect(b.ticket).toMatchObject({ qty: 174, stop: 25.57, target: 26.11, limitPrice: 25.75 });
    expect(b.verdict?.verdict).toBe("PASS"); // 174 × 0.18 = $31.32 at the stop, under $50
  });
  it("explains a plan it cannot build", () => {
    expect(buildEntry({ ...plan, stopPrice: 26 }, S, EMPTY_DAY, IN_WINDOW).problem).toBe("The stop must be below the entry.");
  });
  it("changes the fingerprint with any field, not with key order", () => {
    const reordered = Object.fromEntries(Object.entries(ibit).reverse()) as EntryTicket;
    expect(fingerprint(reordered)).toBe(fingerprint(ibit));
    expect(fingerprint({ ...ibit, qty: 146 })).not.toBe(fingerprint(ibit));
  });
  it("counts working entries toward today's limits and busy symbols", () => {
    const o = { id: "o", kind: "entry", status: "submitted", symbol: "SPY", payload: { ...ibit, symbol: "SPY" } } as unknown as OrderTicket;
    const d = dayState([] as Trade[], [o], S, "2026-12-17", null);
    expect(d).toMatchObject({ tradesToday: 1, riskUsed: 26.1, busySymbols: ["SPY"] });
    expect(dayState([], [o], S, "2026-12-17", null, "o").tradesToday).toBe(0);
  });
});
