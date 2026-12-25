import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memberMayOpen, roleOf } from "@/lib/access-rules";

const db = (row: { active: boolean } | null) =>
  ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) as unknown as SupabaseClient;

describe("who may use the desk", () => {
  const before = process.env.ALLOWED_EMAIL;
  beforeEach(() => void (process.env.ALLOWED_EMAIL = "Owner@x.test"));
  afterEach(() => void (process.env.ALLOWED_EMAIL = before));

  it("knows the owner, active members and nobody else", async () => {
    expect(await roleOf(db(null), { sub: "1", email: "owner@X.test" })).toBe("owner");
    expect(await roleOf(db({ active: true }), { sub: "2", email: "a@x.test" })).toBe("member");
    expect(await roleOf(db({ active: false }), { sub: "2", email: "a@x.test" })).toBeNull();
    expect(await roleOf(db(null), { sub: "3", email: "a@x.test" })).toBeNull();
    expect(await roleOf(db(null), null)).toBeNull();
  });
  it("makes nobody the owner when the owner's email is not set", async () => {
    process.env.ALLOWED_EMAIL = "";
    expect(await roleOf(db(null), { sub: "1", email: "" })).toBeNull();
  });
  it("gives members the gold and Bitcoin pages only", () => {
    expect(["/gold", "/gold/live", "/gold-account", "/btc", "/btc-account", "/mt5/candles", "/connect"].every(memberMayOpen)).toBe(true);
    expect(["/", "/orders", "/settings", "/settings/backup", "/journal/export", "/plan", "/goldx", "/mt5"].some(memberMayOpen)).toBe(false);
  });
});

// A server action can be called from any page a person may open, so each one has to check who is asking.
describe("server actions", () => {
  const files = readdirSync("src/app", { recursive: true, encoding: "utf8" }).filter((f) => /actions\.ts$/.test(f)).map((f) => join("src/app", f));
  const FOR_MEMBERS = ["gold-account/actions.ts", "btc-account/actions.ts", "connect/actions.ts"];
  const SIGN_IN = ["login/actions.ts", "join/actions.ts", "signup/actions.ts", "mfa-actions.ts"];

  it("lets members call only their own", () => {
    const open = files.filter((f) => readFileSync(f, "utf8").includes("signedInUserId"));
    expect(open.map((f) => FOR_MEMBERS.find((m) => f.endsWith(m)) ?? f).sort()).toEqual([...FOR_MEMBERS].sort());
  });
  it("keeps every stock page to the owner", () => {
    const pages = readdirSync("src/app/(desk)", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("page.tsx"));
    const stock = pages.filter((f) => !/^(gold|gold-account|btc|btc-account|connect)\//.test(f));
    expect(stock.length).toBeGreaterThan(8);
    for (const f of stock) {
      const text = readFileSync(join("src/app/(desk)", f), "utf8");
      // The two planner pages share one component, which has the check.
      expect(f.startsWith("plan/") ? readFileSync("src/app/(desk)/plan/planner.tsx", "utf8") : text, f).toContain("await ownerOnly()");
    }
  });
  it("checks for the owner in every other file", () => {
    for (const f of files.filter((f) => ![...FOR_MEMBERS, ...SIGN_IN, "health-actions.ts"].some((x) => f.endsWith(x)))) {
      expect(readFileSync(f, "utf8"), f).toContain("currentUserId()");
    }
  });
});
