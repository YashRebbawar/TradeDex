import { describe, expect, it } from "vitest";
import type { PaperTrade } from "@/lib/data/gold";
import { nearestRule, patternOf, patterns } from "@/lib/gold-lessons";

const t = (result: PaperTrade["result"], tags: string[], pnlUsd: number) => ({ result, tags, pnlUsd }) as PaperTrade;

describe("gold lessons", () => {
  it("puts each trade in one plain pattern", () => {
    expect(patternOf(t("stop", ["wrong_direction", "quick_stop"], -5)).key).toBe("wrong");
    expect(patternOf(t("stop", ["target_too_far"], -5)).key).toBe("near");
    expect(patternOf(t("stop", [], -5)).key).toBe("faded");
    expect(patternOf(t("expired", ["no_follow_through"], 1)).key).toBe("quiet");
    expect(patternOf(t("tp2", ["clean_entry"], 9)).key).toBe("won");
  });
  it("counts patterns, most frequent first", () => {
    const p = patterns([t("stop", ["target_too_far"], -5.79), t("stop", ["wrong_direction"], -10), t("stop", ["wrong_direction"], -9)]);
    expect(p.map((x) => [x.pattern.key, x.n, x.pnl])).toEqual([["wrong", 2, -19], ["near", 1, -5.79]]);
  });
  it("finds the losing setup closest to a rule", () => {
    expect(nearestRule({ setup: { A: { n: 14, win: 0.5, pnl: 9, r: 0.1 }, B: { n: 12, win: 0.3, pnl: -21, r: -0.3 } } })).toEqual({ name: "B", n: 12 });
    expect(nearestRule({})).toBeNull();
  });
});
