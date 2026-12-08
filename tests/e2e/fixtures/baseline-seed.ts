import type { PrismaClient } from "../../../src/generated/prisma/client.ts";

export interface BaselineSeedOptions {
  /** 是否写入默认站点联系配置（用于需要次入口可见的点云/冒烟场景）。 */
  includeCloudSiteSetting?: boolean;
}

/**
 * 为公开站端到端测试注入隔离基线数据（文章、作品、标签与边界测试样本）。
 */
export async function seedBaselineDatabase(
  prisma: PrismaClient,
  options: BaselineSeedOptions = {},
): Promise<void> {
  if (options.includeCloudSiteSetting) {
    await prisma.siteSetting.upsert({
      where: { id: 1 },
      create: { id: 1, contactUrl: "mailto:hello@example.test" },
      update: { contactUrl: "mailto:hello@example.test" },
    });
  }

  await prisma.project.create({
    data: {
      id: "http-internal",
      slug: "http-internal",
      name: "测试内链作品",
      description: "展示 Markdown 项目详情。",
      type: "实验作品",
      body: "## 项目背景\n\n这是通过 HTTP 验证的项目正文。\n\n访问 [示例入口](https://trace.example)。",
      contentLanguage: "zh",
      cardTarget: "INTERNAL",
      status: "PUBLISHED",
      url: "https://trace.example",
      firstPublishedAt: new Date("2024-09-08T00:00:00Z"),
      createdAt: new Date("2024-09-08T00:00:00Z"),
      updatedAt: new Date("2024-09-08T00:00:00Z"),
    },
  });

  await prisma.project.create({
    data: {
      id: "http-withdrawn",
      slug: "http-withdrawn",
      name: "已撤下作品",
      description: "不应公开。",
      type: "实验作品",
      body: "## 草稿",
      contentLanguage: "zh",
      cardTarget: "INTERNAL",
      status: "WITHDRAWN",
      firstPublishedAt: new Date("2024-09-09T00:00:00Z"),
      createdAt: new Date("2024-09-09T00:00:00Z"),
      updatedAt: new Date("2024-09-09T00:00:00Z"),
    },
  });

  await prisma.project.createMany({
    data: [
      {
        slug: "personal-website",
        name: "个人网站",
        description: "用于验证公开作品的外链去向。",
        cardTarget: "EXTERNAL",
        url: "https://example.com",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2024-09-10T00:00:00Z"),
      },
      {
        slug: "open-source-tool",
        name: "开源工具",
        description: "用于验证公开作品的发布时间排序。",
        cardTarget: "EXTERNAL",
        url: "https://github.com/example",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2024-09-09T00:00:00Z"),
      },
      {
        slug: "side-project",
        name: "实验性小项目",
        description: "用于验证后台对作品草稿的访问限制。",
        cardTarget: "INTERNAL",
        status: "DRAFT",
      },
      {
        id: "http-project-invalid-external",
        slug: "http-project-invalid-external",
        name: "无效外链作品",
        description: "不应链接。",
        cardTarget: "EXTERNAL",
        url: "http:ego-missing-route",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2025-01-04T00:00:00Z"),
        featuredRank: null,
      },
      {
        id: "http-project-no-date",
        slug: "http-project-no-date",
        name: "缺发布时间外链",
        description: "不应公开。",
        cardTarget: "EXTERNAL",
        url: "https://missing-date.example",
        status: "PUBLISHED",
        featuredRank: 2,
      },
      {
        id: "http-project-empty-slug",
        slug: "",
        name: "空地址站内作品",
        description: "不应链接。",
        body: "正文",
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2025-01-02T00:00:00Z"),
        featuredRank: 3,
      },
      {
        id: "http-project-invalid-slug",
        slug: "ego/invalid",
        name: "非法 slug 站内作品",
        description: "不应链接。",
        body: "正文",
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2025-01-01T12:00:00Z"),
        featuredRank: null,
      },
      {
        id: "http-project-featured-valid",
        slug: "http-project-featured-valid",
        name: "精选有效外链作品",
        description: "应显示。",
        cardTarget: "EXTERNAL",
        url: "https://ego-valid.example/path",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2025-01-01T00:00:00Z"),
        featuredRank: null,
      },
    ],
  });

  await prisma.article.create({
    data: {
      id: "http-article-empty-slug",
      slug: "",
      title: "空地址历史文章",
      excerpt: "不得生成公开入口。",
      bodyLanguage: "zh",
      body: "旧文章正文",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-22T00:00:00.000Z"),
      tags: { create: [{ id: "http-tag-empty-slug", name: "空地址标签" }] },
    },
  });

  await prisma.article.create({
    data: {
      id: "http-article-invalid-slug",
      slug: "ego/invalid",
      title: "历史非法 slug 文章",
      excerpt: "不得生成公开入口。",
      bodyLanguage: "zh",
      body: "历史文章正文",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-21T12:00:00.000Z"),
      featuredRank: 1,
      tags: { create: [{ id: "http-tag-invalid-slug", name: "非法 slug 标签" }] },
    },
  });

  await prisma.article.create({
    data: {
      id: "http-article-ai",
      slug: "http-article-ai",
      title: "AI 技术文章",
      excerpt: "带有 AI 标签的公开文章。",
      bodyLanguage: "zh",
      body: "## AI 实践\n\n这篇文章用于验证标签入口。",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-21T00:00:00.000Z"),
      tags: { create: [{ id: "http-tag-ai", name: "AI" }] },
    },
  });

  await prisma.article.create({
    data: {
      id: "http-article-writing",
      slug: "http-article-writing",
      title: "未筛选的写作文章",
      excerpt: "这篇文章没有 AI 标签。",
      bodyLanguage: "zh",
      body: "## 写作\n\n用于检验标签筛选。",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-20T00:00:00.000Z"),
    },
  });

  const extraArticles: Array<[string, string, string]> = [
    ["http-article-new", "较新的文章", "2026-11-19T00:00:00.000Z"],
    ["http-article-tie-a", "同日文章 A", "2026-11-18T00:00:00.000Z"],
    ["http-article-tie-b", "同日文章 B", "2026-11-18T00:00:00.000Z"],
    ["http-article-old-a", "较早文章 A", "2026-11-17T00:00:00.000Z"],
    ["http-article-old-b", "较早文章 B", "2026-11-16T00:00:00.000Z"],
    ["http-article-old-c", "较早文章 C", "2026-11-15T00:00:00.000Z"],
  ];

  for (const [id, title, firstPublishedAt] of extraArticles) {
    await prisma.article.create({
      data: {
        id,
        slug: id,
        title,
        excerpt: "连续浏览验收文章。",
        bodyLanguage: "zh",
        body: "## 正文\n\n隔离验收数据。",
        status: "PUBLISHED",
        firstPublishedAt: new Date(firstPublishedAt),
      },
    });
  }
}
