import { describe, expect, test } from "vitest";
import {
  isValidExternalProjectUrl,
  resolveProjectCardTarget,
} from "@/lib/project-card-target";

const publishedAt = new Date("2026-11-20T00:00:00.000Z");

describe("project-card-target", () => {
  test("isValidExternalProjectUrl 仅接受带主机名的 http/https 地址", () => {
    expect(isValidExternalProjectUrl("https://example.com/work")).toBe(true);
    expect(isValidExternalProjectUrl("http://example.com")).toBe(true);
    expect(isValidExternalProjectUrl(null)).toBe(false);
    expect(isValidExternalProjectUrl("")).toBe(false);
    expect(isValidExternalProjectUrl("javascript:alert(1)")).toBe(false);
    expect(isValidExternalProjectUrl("mailto:hi@example.com")).toBe(false);
    expect(isValidExternalProjectUrl("https://")).toBe(false);
    expect(isValidExternalProjectUrl("https://?target=example.com")).toBe(false);
    expect(isValidExternalProjectUrl("https://bad host.example")).toBe(false);
  });

  test("resolveProjectCardTarget 隔离非公开与字段残缺作品", () => {
    expect(
      resolveProjectCardTarget({
        cardTarget: "EXTERNAL",
        url: "https://example.com/work",
        slug: "demo",
        status: "DRAFT",
        firstPublishedAt: publishedAt,
        body: null,
        contentLanguage: null,
      }),
    ).toEqual({ kind: "UNAVAILABLE" });

    expect(
      resolveProjectCardTarget({
        cardTarget: "EXTERNAL",
        url: "https://example.com/work",
        slug: "demo",
        status: "PUBLISHED",
        firstPublishedAt: null,
        body: null,
        contentLanguage: null,
      }),
    ).toEqual({ kind: "UNAVAILABLE" });

    expect(
      resolveProjectCardTarget({
        cardTarget: "EXTERNAL",
        url: "https://example.com/work",
        slug: "demo",
        status: "PUBLISHED",
        firstPublishedAt: publishedAt,
        body: null,
        contentLanguage: null,
      }),
    ).toEqual({ kind: "EXTERNAL", href: "https://example.com/work" });

    expect(
      resolveProjectCardTarget({
        cardTarget: "EXTERNAL",
        url: "ftp://example.com/work",
        slug: "demo",
        status: "PUBLISHED",
        firstPublishedAt: publishedAt,
        body: null,
        contentLanguage: null,
      }),
    ).toEqual({ kind: "UNAVAILABLE" });

    expect(
      resolveProjectCardTarget({
        cardTarget: "INTERNAL",
        url: null,
        slug: "valid-project",
        status: "PUBLISHED",
        firstPublishedAt: publishedAt,
        body: "## 正文",
        contentLanguage: "zh",
      }),
    ).toEqual({ kind: "INTERNAL", href: "/projects/valid-project" });

    // 站内详情缺少正文、非法语言或非法 slug 一律视为不可用
    expect(
      resolveProjectCardTarget({
        cardTarget: "INTERNAL",
        url: null,
        slug: "valid-project",
        status: "PUBLISHED",
        firstPublishedAt: publishedAt,
        body: "",
        contentLanguage: "zh",
      }),
    ).toEqual({ kind: "UNAVAILABLE" });

    expect(
      resolveProjectCardTarget({
        cardTarget: "INTERNAL",
        url: null,
        slug: "valid-project",
        status: "PUBLISHED",
        firstPublishedAt: publishedAt,
        body: "## 正文",
        contentLanguage: "fr",
      }),
    ).toEqual({ kind: "UNAVAILABLE" });

    expect(
      resolveProjectCardTarget({
        cardTarget: "INTERNAL",
        url: null,
        slug: "Invalid_Slug",
        status: "PUBLISHED",
        firstPublishedAt: publishedAt,
        body: "## 正文",
        contentLanguage: "en",
      }),
    ).toEqual({ kind: "UNAVAILABLE" });
  });
});
