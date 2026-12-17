import { describe, expect, it } from "vitest";
import { maxLossAtStop, openResult, progressBetween, resultR, resultUsd } from "@/lib/r";

describe("results in R", () => {
  // The plan's IBIT example: 145 filled at 25.74, stop 25.57, target 26.11.
  it("measures a target hit against the risk at the stop", () => {
    expect(resultUsd(25.74, 26.11, 145)).toBe(53.65);
    expect(resultR(25.74, 26.11, 25.57)).toBe(2.18);
  });
  it("is -1R when the stop fills exactly", () => {
    expect(resultR(25.74, 25.57, 25.57)).toBe(-1);
  });
  it("has no R without a stop, or with a stop at or above entry", () => {
    expect(resultR(10, 11, null)).toBeNull();
    expect(resultR(10, 11, 10)).toBeNull();
    expect(resultR(10, 11, 10.5)).toBeNull();
  });
  it("gives max loss at the stop and the open result", () => {
    expect(maxLossAtStop(25.75, 25.57, 145)).toBe(26.1);
    expect(openResult(25.74, 25.86, 145, 25.57)).toEqual({ usd: 17.4, r: 0.71 });
  });
  it("clamps progress between stop and target", () => {
    expect(progressBetween(25.57, 25.57, 26.11)).toBe(0);
    expect(progressBetween(30, 25.57, 26.11)).toBe(1);
    expect(progressBetween(25.84, 25.57, 26.11)).toBeCloseTo(0.5);
  });
});
