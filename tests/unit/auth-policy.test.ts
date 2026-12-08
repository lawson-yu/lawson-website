import { describe, expect, test } from "vitest";
import { isSiteOwner, parseAdminEmails } from "@/lib/auth-policy";

describe("parseAdminEmails", () => {
  test("忽略大小写、多余空格、空项与重复项，空串返回空列表", () => {
    expect(parseAdminEmails("")).toEqual([]);
    expect(parseAdminEmails(" ,  , \t ")).toEqual([]);
    expect(parseAdminEmails(" OWNER@Example.com , second@example.com , owner@example.com ")).toEqual([
      "owner@example.com",
      "second@example.com",
    ]);
  });

  test("未传参时从环境变量 ADMIN_EMAILS 读取并规范化", () => {
    const original = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = " Admin@Example.com, ,second@EXAMPLE.com ";

    try {
      expect(parseAdminEmails()).toEqual(["admin@example.com", "second@example.com"]);
    } finally {
      if (original === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = original;
    }
  });
});

describe("isSiteOwner", () => {
  test("站长白名单忽略邮箱大小写与首尾空格，并拒绝未验证或名单外账号", () => {
    const original = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = "owner@example.com, second@example.com ";

    try {
      expect(isSiteOwner("OWNER@example.com", true)).toBe(true);
      expect(isSiteOwner("  Second@Example.com ", true)).toBe(true);
      expect(isSiteOwner("OWNER@example.com", false)).toBe(false);
      expect(isSiteOwner("visitor@example.com", true)).toBe(false);
      expect(isSiteOwner("", true)).toBe(false);
      expect(isSiteOwner("   ", true)).toBe(false);
      expect(isSiteOwner(null, true)).toBe(false);
      expect(isSiteOwner(undefined, true)).toBe(false);
    } finally {
      if (original === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = original;
    }
  });

  test("白名单为空时拒绝所有账号", () => {
    expect(isSiteOwner("owner@example.com", true, "")).toBe(false);
    expect(isSiteOwner("owner@example.com", true, " , ")).toBe(false);
  });
});
