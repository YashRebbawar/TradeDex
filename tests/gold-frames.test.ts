import { describe, expect, it } from "vitest";
import { GOLD_DEFAULT_WINDOWS, blockCover, inWindow, istMinutes, parseWindows, windowText } from "@/lib/gold-frames";

const utc = (s: string) => new Date(`${s}Z`);

describe("gold hours", () => {
  it("reads IST from UTC", () => {
    expect(istMinutes(utc("2026-12-16T08:00:00"))).toBe(13 * 60 + 30);
    expect(istMinutes(utc("2026-12-16T20:00:00"))).toBe(90);
  });

  it("matches the worker's window rules", () => {
    const london = { on: true, from: "13:30", to: "18:30" };
    expect(inWindow(utc("2026-12-16T08:00:00"), london)).toBe(true);
    expect(inWindow(utc("2026-12-16T13:00:00"), london)).toBe(false); // end excluded
    const night = { on: true, from: "22:00", to: "02:00" };
    expect(inWindow(utc("2026-12-16T19:00:00"), night)).toBe(true);
    expect(inWindow(utc("2026-12-16T21:00:00"), night)).toBe(false);
    expect(inWindow(utc("2026-12-16T03:00:00"), GOLD_DEFAULT_WINDOWS["5min"])).toBe(true);
    expect(inWindow(utc("2026-12-16T08:00:00"), { ...london, on: false })).toBe(false);
  });

  it("fills defaults and drops bad times", () => {
    expect(parseWindows(null)).toEqual(GOLD_DEFAULT_WINDOWS);
    const w = parseWindows({ "15min": { on: true, from: "13:30", to: "18:30" }, "1h": { on: true, from: "25:00", to: "x" } });
    expect(w["15min"]).toEqual({ on: true, from: "13:30", to: "18:30" });
    expect(w["1h"]).toEqual({ on: true, from: "00:00", to: "00:00" });
    expect(windowText(w["5min"])).toBe("all day");
    expect(windowText(w["15min"])).toBe("13:30-18:30 IST");
  });

  it("measures how much of a 3-hour block the hours cover", () => {
    const w = { on: true, from: "13:30", to: "18:30" };
    expect(blockCover(w, "12:00", "15:00")).toBe(0.5);
    expect(blockCover(w, "15:00", "18:00")).toBe(1);
    expect(blockCover(w, "21:00", "00:00")).toBe(0);
    expect(blockCover({ on: true, from: "22:00", to: "02:00" }, "21:00", "00:00")).toBeCloseTo(2 / 3);
  });
});
