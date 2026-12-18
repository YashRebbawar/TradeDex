import { describe, expect, it } from "vitest";
import { blockWindow, earningsLabel, nextDate } from "@/lib/calendar";

describe("earnings labels", () => {
  it("names today, tomorrow and the coming week", () => {
    expect(earningsLabel("2027-01-13", "2027-01-13")).toBe("Earnings today");
    expect(earningsLabel("2027-01-14", "2027-01-13")).toBe("Earnings tomorrow");
    expect(earningsLabel("2027-01-19", "2027-01-13")).toBe("Earnings Tue 19 Jan");
    expect(earningsLabel("2027-01-25", "2027-01-13")).toBeNull();
    expect(earningsLabel("2027-01-12", "2027-01-13")).toBeNull();
    expect(earningsLabel(null, "2027-01-13")).toBeNull();
  });
  it("takes the earliest date not in the past", () => {
    expect(nextDate("2027-01-13", "2027-01-20", null, "2027-01-15", "2027-01-02")).toBe("2027-01-15");
    expect(nextDate("2027-01-13", "2027-01-02", undefined)).toBeNull();
  });
});

describe("release windows", () => {
  it("matches the worker", () => {
    expect(blockWindow({ kind: "policy_rate", top: true })).toEqual([30, 60]);
    expect(blockWindow({ kind: "inflation", top: true })).toEqual([15, 15]);
    expect(blockWindow({ kind: "policy_minutes", top: false })).toEqual([5, 15]);
  });
});
