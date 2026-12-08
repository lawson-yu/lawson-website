import { describe, expect, test } from "vitest";
import { isSiteOwner } from "@/lib/auth-policy";

describe("isSiteOwner", () => {
  test("站长白名单忽略邮箱大小写并拒绝名单外账号", () => {
    const original = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = "owner@example.com, second@example.com ";

    try {
      expect(isSiteOwner("OWNER@example.com", true)).toBe(true);
      expect(isSiteOwner("OWNER@example.com", false)).toBe(false);
      expect(isSiteOwner("visitor@example.com", true)).toBe(false);
      expect(isSiteOwner(undefined, true)).toBe(false);
    } finally {
      if (original === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = original;
    }
  });
});
