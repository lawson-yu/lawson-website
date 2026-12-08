import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("next/server", () => ({
  connection: async () => {},
}));

vi.mock("next/cache", () => ({
  cacheTag: () => {},
}));

import { getPrisma } from "@/server/db";
import { rssResponse } from "@/server/rss";
import { PRISMA_BIN } from "../isolated-next-project.mjs";
import { startTempPostgres, type TempPostgresHandle } from "./postgres-fixture";

const TEST_ORIGIN = "https://rss.example.test";

describe("RSS 订阅源生成与 guid 稳定性集成测试", () => {
  let handle: TempPostgresHandle;
  let prisma: ReturnType<typeof getPrisma> | undefined;
  let previousSiteUrl: string | undefined;

  beforeAll(async () => {
    previousSiteUrl = process.env.SITE_URL;
    process.env.SITE_URL = TEST_ORIGIN;
    handle = startTempPostgres({
      dirPrefix: "lawson-rss-",
      projectPrefix: "lawson-rss",
      commandTimeoutMs: 60_000,
    });
    execFileSync(PRISMA_BIN(handle.root), ["migrate", "deploy"], {
      ...handle.execOptions,
      env: { ...handle.env, DATABASE_URL: handle.databaseUrl },
    });
    prisma = getPrisma();
  });

  afterAll(async () => {
    if (previousSiteUrl === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = previousSiteUrl;
    try {
      await prisma?.$disconnect();
    } finally {
      await handle?.cleanup();
    }
  });

  test("三个 RSS 源正确转义、按首次发布时间倒序输出已发布内容，并在撤下改名重发后保持 guid 与 pubDate 不变", async () => {
    const db = prisma!;
    await db.article.createMany({
      data: [
        {
          id: "a",
          slug: "article-a",
          title: "文章 & <标题>",
          excerpt: "摘要 & <内容>",
          body: "正文",
          bodyLanguage: "en",
          status: "PUBLISHED",
          firstPublishedAt: new Date("2024-01-01T00:00:00.000Z"),
        },
        {
          id: "draft",
          slug: "article-draft",
          title: "草稿",
          excerpt: "摘要",
          body: "正文",
          bodyLanguage: "zh",
          status: "DRAFT",
          firstPublishedAt: null,
        },
        {
          id: "withdrawn",
          slug: "article-withdrawn",
          title: "撤下文章",
          excerpt: "摘要",
          body: "正文",
          bodyLanguage: "zh",
          status: "WITHDRAWN",
          firstPublishedAt: new Date("2023-01-01T00:00:00.000Z"),
        },
      ],
    });
    await db.project.createMany({
      data: [
        {
          id: "p",
          slug: "project-p",
          name: "作品 & 名称",
          description: "作品摘要",
          type: "",
          body: "正文",
          contentLanguage: "zh",
          cardTarget: "INTERNAL",
          url: null,
          status: "PUBLISHED",
          firstPublishedAt: new Date("2024-02-01T00:00:00.000Z"),
        },
        {
          id: "e",
          slug: "project-e",
          name: "外链作品",
          description: "外链摘要",
          type: "",
          body: null,
          contentLanguage: null,
          cardTarget: "EXTERNAL",
          url: "https://example.com/?a=1&b=2",
          status: "PUBLISHED",
          firstPublishedAt: new Date("2024-03-01T00:00:00.000Z"),
        },
        {
          id: "w",
          slug: "project-w",
          name: "撤下作品",
          description: "摘要",
          type: "",
          body: "正文",
          contentLanguage: "zh",
          cardTarget: "INTERNAL",
          url: null,
          status: "WITHDRAWN",
          firstPublishedAt: new Date("2023-01-01T00:00:00.000Z"),
        },
      ],
    });

    const readFeed = async (kind: "all" | "articles" | "projects") => {
      const response = await rssResponse(kind);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/application\/rss\+xml/);
      return response.text();
    };

    const all = await readFeed("all");
    const articles = await readFeed("articles");
    const projects = await readFeed("projects");

    expect(all).toContain("文章 &amp; &lt;标题&gt;");
    expect(all).toContain("摘要 &amp; &lt;内容&gt;");
    expect(all).toContain(`${TEST_ORIGIN}/en/articles/article-a`);
    expect(all).toContain(`${TEST_ORIGIN}/zh/projects/project-p`);
    expect(all).toContain("https://example.com/?a=1&amp;b=2");
    expect(all).not.toMatch(/草稿|撤下文章|撤下作品/);

    expect(articles).toContain("文章 &amp;");
    expect(articles).not.toMatch(/外链作品|作品摘要/);
    expect(projects).toContain("外链作品");
    expect(projects).not.toContain("文章 &amp;");

    // 按 firstPublishedAt 倒序：外链作品 (2024-03) > 作品 & 名称 (2024-02) > 文章 & <标题> (2024-01)
    expect(all.indexOf("外链作品")).toBeLessThan(all.indexOf("作品 &amp;"));
    expect(all.indexOf("作品 &amp;")).toBeLessThan(all.indexOf("文章 &amp;"));

    const articleItem = all
      .match(/<item>[\s\S]*?<\/item>/g)
      ?.find((entry) => entry.includes("<title>文章 &amp; &lt;标题&gt;</title>"));
    expect(articleItem).toBeDefined();
    expect(articleItem).toContain('<guid isPermaLink="false">article:a</guid>');
    expect(articleItem).toContain("<pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>");

    const externalItem = all
      .match(/<item>[\s\S]*?<\/item>/g)
      ?.find((entry) => entry.includes("<title>外链作品</title>"));
    expect(externalItem).toBeDefined();
    expect(externalItem).toContain('<guid isPermaLink="false">project:e</guid>');

    // 撤下并改名后不再出现在订阅源
    await db.article.update({
      where: { id: "a" },
      data: { status: "WITHDRAWN", title: "修改后的标题" },
    });
    await db.project.update({
      where: { id: "e" },
      data: { status: "WITHDRAWN", name: "修改后的作品", url: "https://example.org/new" },
    });
    const afterWithdraw = await readFeed("all");
    expect(afterWithdraw).not.toMatch(/修改后的标题|修改后的作品/);

    // 重新发布后 guid 与首次 pubDate 保持稳定，链接与标题同步更新
    await db.article.update({ where: { id: "a" }, data: { status: "PUBLISHED" } });
    await db.project.update({ where: { id: "e" }, data: { status: "PUBLISHED" } });
    const republished = await readFeed("all");

    const updatedArticle = republished
      .match(/<item>[\s\S]*?<\/item>/g)
      ?.find((entry) => entry.includes("<title>修改后的标题</title>"));
    expect(updatedArticle).toBeDefined();
    expect(updatedArticle).toContain('<guid isPermaLink="false">article:a</guid>');
    expect(updatedArticle).toContain("<pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>");

    const updatedProject = republished
      .match(/<item>[\s\S]*?<\/item>/g)
      ?.find((entry) => entry.includes("<title>修改后的作品</title>"));
    expect(updatedProject).toBeDefined();
    expect(updatedProject).toContain('<guid isPermaLink="false">project:e</guid>');
    expect(updatedProject).toContain("<pubDate>Fri, 01 Mar 2024 00:00:00 GMT</pubDate>");
    expect(updatedProject).toContain("<link>https://example.org/new</link>");
  });
});
