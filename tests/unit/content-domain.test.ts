import { describe, expect, test } from "vitest";
import { getContentLocale, isContentLanguage } from "@/lib/content-language";
import { isValidSlug } from "@/lib/slug";

describe("content-domain", () => {
  test("正文语言与 slug 仅接受受支持的领域值", () => {
    expect(isContentLanguage("zh")).toBe(true);
    expect(isContentLanguage("en")).toBe(true);
    expect(isContentLanguage("fr")).toBe(false);
    expect(getContentLocale("en")).toBe("en");
    expect(getContentLocale("unexpected")).toBe("zh");

    for (const slug of ["article", "article-2", "2026-update"]) {
      expect(isValidSlug(slug), slug).toBe(true);
    }
    for (const slug of ["", "-article", "article-", "double--hyphen", "Uppercase", "with space", "under_score"]) {
      expect(isValidSlug(slug), slug).toBe(false);
    }
  });
});
