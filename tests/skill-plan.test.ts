import { describe, expect, it } from "vitest";
import { parseSkillPlan } from "@/lib/desk/skill-plan";

// The shape trader-exit writes to trader/plan.json.
const orb = {
  created_by: "trader-exit",
  symbol: "ibit",
  side: "buy",
  date: "2026-12-17",
  setup: "orb",
  entry: 25.74,
  entry_time: "09:47",
  entry_bar: "09:45",
  interval: "5m",
  opening_range: { high: 25.72, low: 25.42, minutes: 15 },
  stop: 25.57,
  stop_rule: "or-mid",
  stop_label: "opening-range midpoint",
  target: 26.11,
  target_r: 2,
  target_label: "2R",
  risk_per_share: 0.17,
  reward_risk: 2.18,
  flat_by: "15:55",
  created_at: "2026-12-17T14:47:00Z",
};

describe("importing a trader-exit plan", () => {
  it("turns an opening-range plan into a desk plan", () => {
    const r = parseSkillPlan(JSON.stringify(orb), "2026-12-18", "15:50");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan).toEqual({
      symbol: "IBIT",
      date: "2026-12-17",
      setup: "opening-range breakout",
      entry: 25.74,
      orHigh: 25.72,
      orLow: 25.42,
      stop: 25.57,
      stopRule: "opening-range midpoint",
      target: 26.11,
      targetR: 2,
      // The desk's earlier flat-by wins over the skill's 15:55.
      flatBy: "15:50",
    });
  });

  it("keeps an earlier flat-by from the skill and works out R when it is missing", () => {
    const r = parseSkillPlan({ ...orb, target_r: undefined, opening_range: null, setup: "level", flat_by: "15:30" }, "2026-12-17", "15:50");
    expect(r.ok && r.plan).toMatchObject({ setup: "level", orHigh: null, flatBy: "15:30", targetR: 2.18 });
  });

  it("refuses plans that break the desk's rules", () => {
    const bad = (patch: object) => parseSkillPlan({ ...orb, ...patch }, "2026-12-17", "15:50");
    expect(bad({ stop: 25.8 })).toEqual({ ok: false, message: "The stop must be below the entry." });
    expect(bad({ target: 25.7 })).toEqual({ ok: false, message: "The target must be above the entry." });
    expect(bad({ side: "sell" }).ok).toBe(false);
    expect(bad({ created_by: "trader-timemachine" }).ok).toBe(false);
    expect(bad({ date: "2026-10-01" })).toEqual({ ok: false, message: "This plan is more than 30 days old." });
    expect(bad({ opening_range: { high: 25, low: 26 } }).ok).toBe(false);
    expect(parseSkillPlan("{not json", "2026-12-17", "15:50").ok).toBe(false);
  });
});
