import { describe, expect, test } from "vitest";
import {
  MAX_ANALYTICS_SEARCH_QUERY_LENGTH,
  sanitizeAnalyticsSearchQuery,
  trackArticleSearch,
} from "@/lib/analytics";

describe("访问分析搜索词脱敏与上报", () => {
  test("sanitizeAnalyticsSearchQuery 裁剪空白、限制长度并过滤疑似邮箱和空输入", () => {
    expect(MAX_ANALYTICS_SEARCH_QUERY_LENGTH).toBe(80);
    expect(sanitizeAnalyticsSearchQuery(undefined)).toBeNull();
    expect(sanitizeAnalyticsSearchQuery(null)).toBeNull();
    expect(sanitizeAnalyticsSearchQuery("")).toBeNull();
    expect(sanitizeAnalyticsSearchQuery("   \t\n　 ")).toBeNull();

    expect(sanitizeAnalyticsSearchQuery("  Next.js 缓存  ")).toBe("Next.js 缓存");
    expect(sanitizeAnalyticsSearchQuery("React 19")).toBe("React 19");

    // 含 @ 或全角 ＠ 的疑似邮箱输入不上报，即使 @ 出现在第 80 个字符之后也应跳过
    expect(sanitizeAnalyticsSearchQuery("user@example.com")).toBeNull();
    expect(sanitizeAnalyticsSearchQuery("  contact me@domain.org ")).toBeNull();
    expect(sanitizeAnalyticsSearchQuery("user＠example.com")).toBeNull();
    expect(sanitizeAnalyticsSearchQuery(`${"a".repeat(85)}@example.com`)).toBeNull();

    // 最长 80 字符截断，并保持完整 Unicode 字符不被截断成半个代理对
    const longAscii = "x".repeat(95);
    expect(sanitizeAnalyticsSearchQuery(`  ${longAscii}  `)).toBe("x".repeat(80));

    const spacedLong = `${"a".repeat(79)} bbbbb`;
    expect(sanitizeAnalyticsSearchQuery(spacedLong)).toBe("a".repeat(79));

    const emojiLong = "🚀".repeat(85);
    const sanitizedEmoji = sanitizeAnalyticsSearchQuery(emojiLong);
    expect(sanitizedEmoji).not.toBeNull();
    expect(Array.from(sanitizedEmoji!).length).toBe(80);
  });

  test("trackArticleSearch 在 SSR 或未加载 Umami 时安全跳过，有效查询触发 article-search 上报", () => {
    // Node/SSR 环境无 window，不应抛错
    expect(trackArticleSearch("Next.js")).toBe(false);

    const originalWindow = globalThis.window;
    try {
      const tracked: Array<{ name: string; data: Record<string, string> }> = [];
      (globalThis as unknown as { window: unknown }).window = {
        umami: {
          track: (name: string, data: Record<string, string>) => tracked.push({ name, data }),
        },
      };

      expect(trackArticleSearch("   ")).toBe(false);
      expect(trackArticleSearch("private@example.com")).toBe(false);
      expect(trackArticleSearch("  PostgreSQL 索引  ")).toBe(true);
      expect(trackArticleSearch("k".repeat(90))).toBe(true);

      expect(tracked).toEqual([
        { name: "article-search", data: { query: "PostgreSQL 索引" } },
        { name: "article-search", data: { query: "k".repeat(80) } },
      ]);

      // window 存在但 umami 未就绪时同样安全
      (globalThis as unknown as { window: unknown }).window = {};
      expect(trackArticleSearch("Next.js")).toBe(false);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: unknown }).window = originalWindow;
      }
    }
  });
});
