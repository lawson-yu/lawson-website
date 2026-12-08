import { describe, expect, test } from "vitest";
import {
  ARTICLE_BATCH_SIZE,
  MAX_ARTICLE_LIMIT,
  buildArticleSearchText,
  buildArticlesHref,
  clampArticleLimit,
  normalizeSearchQuery,
} from "@/lib/article-search";

describe("article-search", () => {
  test("buildArticleSearchText 保留标题、摘要、正文、代码与链接可见文字，移除 Markdown 标记与链接目标", () => {
    const text = buildArticleSearchText({
      title: "Next.js 缓存实践",
      excerpt: "使用 PostgreSQL 检索中英文内容。",
      body: [
        "## 架构说明",
        "",
        "这里包含 **加粗说明**、*斜体提示*、`inline_code_token` 和 [可见链接文字](https://hidden-target.example/secret-path?x=1)。",
        "",
        "![封面描述](https://media.example/hidden-image.webp)",
        "",
        "[参考文档][ref-1]",
        "",
        "[ref-1]: https://hidden-ref.example/never-match",
        "",
        "<https://hidden-autolink.example/nope>",
        "",
        "```ts",
        "export function query_articles(limit: Array<string>) {",
        "  return 'CODE_SNIPPET_TOKEN';",
        "}",
        "```",
        "",
        "> 引用里的 连续中文词组 测试。",
      ].join("\n"),
    });

    expect(text).toMatch(/Next\.js 缓存实践/);
    expect(text).toMatch(/PostgreSQL 检索中英文内容/);
    expect(text).toMatch(/架构说明/);
    expect(text).toMatch(/加粗说明/);
    expect(text).toMatch(/斜体提示/);
    expect(text).toMatch(/inline_code_token/);
    expect(text).toMatch(/可见链接文字/);
    expect(text).toMatch(/封面描述/);
    expect(text).toMatch(/参考文档/);
    expect(text).toMatch(/query_articles\(limit: Array<string>\)/);
    expect(text).toMatch(/CODE_SNIPPET_TOKEN/);
    expect(text).toMatch(/连续中文词组/);

    expect(text).not.toMatch(/##/);
    expect(text).not.toMatch(/\*\*/);
    expect(text).not.toMatch(/```/);
    expect(text).not.toMatch(/hidden-target\.example/);
    expect(text).not.toMatch(/secret-path/);
    expect(text).not.toMatch(/hidden-image\.webp/);
    expect(text).not.toMatch(/hidden-ref\.example/);
    expect(text).not.toMatch(/never-match/);
    expect(text).not.toMatch(/hidden-autolink\.example/);
    expect(text).not.toMatch(/\[ref-1\]/);
  });

  test("buildArticleSearchText 与 normalizeSearchQuery 执行 NFKC 归一化并折叠空白", () => {
    const text = buildArticleSearchText({
      title: "ＦｕｌｌＷｉｄｔｈ　标题",
      excerpt: "  多   空格  ",
      body: "普通\n\n正文",
    });

    expect(text).toBe("FullWidth 标题 多 空格 普通 正文");
    expect(normalizeSearchQuery("  Ｒｅｄｉｓ　  缓存  ")).toBe("Redis 缓存");
    expect(normalizeSearchQuery("   ")).toBe("");
    expect(normalizeSearchQuery(undefined)).toBe("");
  });

  test("clampArticleLimit 限制下限为首批大小且不超过最大上限", () => {
    expect(clampArticleLimit(undefined)).toBe(ARTICLE_BATCH_SIZE);
    expect(clampArticleLimit("abc")).toBe(ARTICLE_BATCH_SIZE);
    expect(clampArticleLimit("0")).toBe(ARTICLE_BATCH_SIZE);
    expect(clampArticleLimit("3")).toBe(ARTICLE_BATCH_SIZE);
    expect(clampArticleLimit("12")).toBe(12);
    expect(clampArticleLimit(String(MAX_ARTICLE_LIMIT + 500))).toBe(MAX_ARTICLE_LIMIT);
    expect(clampArticleLimit("999999999")).toBe(MAX_ARTICLE_LIMIT);
  });

  test("buildArticlesHref 按参数稳定生成文章列表链接", () => {
    expect(buildArticlesHref({})).toBe("/articles");
    expect(buildArticlesHref({ q: "  Redis 缓存 " })).toBe("/articles?q=Redis+%E7%BC%93%E5%AD%98");
    expect(buildArticlesHref({ tag: "tag-ai" })).toBe("/articles?tag=tag-ai");
    expect(buildArticlesHref({ q: "Redis", tag: "tag-ai", limit: 12 })).toBe(
      "/articles?q=Redis&tag=tag-ai&limit=12",
    );
    expect(buildArticlesHref({ q: "Redis", limit: ARTICLE_BATCH_SIZE })).toBe("/articles?q=Redis");
  });
});
