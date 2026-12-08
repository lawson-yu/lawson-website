import { describe, expect, test, vi } from "vitest";

const { connectionMock } = vi.hoisted(() => ({
  connectionMock: vi.fn(async () => {}),
}));
vi.mock("next/server", () => ({
  connection: connectionMock,
}));

import robots from "@/app/robots";
import {
  buildDetailMetadata,
  buildHomeMetadata,
  buildListMetadata,
} from "@/lib/seo";

describe("详情页元数据（ADR 0006 与分享图规则）", () => {
  test("中文正文文章详情：canonical 和 x-default 指向 zh，封面用绝对原图地址", () => {
    const metadata = buildDetailMetadata({
      section: "articles",
      slug: "hello-ai",
      title: "AI 工程实践",
      description: "记录一次模型推理优化。",
      bodyLanguage: "zh",
      coverImageKey: "media/2026/11/cover.jpg",
      publishedTime: new Date("2026-11-20T00:00:00Z"),
      siteOrigin: "https://lawson-codes.dev",
      mediaBaseUrl: "https://media.lawson-codes.dev",
    });

    expect(metadata.metadataBase?.toString()).toBe("https://lawson-codes.dev/");
    expect(metadata.alternates?.canonical).toBe("/zh/articles/hello-ai");
    expect(metadata.alternates?.languages).toEqual({
      zh: "/zh/articles/hello-ai",
      en: "/en/articles/hello-ai",
      "x-default": "/zh/articles/hello-ai",
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(metadata.openGraph).toMatchObject({
      type: "article",
      locale: "zh_CN",
      alternateLocale: ["en_US"],
      url: "/zh/articles/hello-ai",
      publishedTime: "2026-11-20T00:00:00.000Z",
      authors: ["Lawson"],
      images: [
        {
          url: "https://media.lawson-codes.dev/media/2026/11/cover.jpg",
          width: 1200,
          height: 630,
          alt: "AI 工程实践",
        },
      ],
    });
    expect(metadata.twitter).toEqual({
      card: "summary_large_image",
      title: "AI 工程实践",
      description: "记录一次模型推理优化。",
      images: ["https://media.lawson-codes.dev/media/2026/11/cover.jpg"],
    });
  });

  test("英文正文站内项目无封面：canonical 和 x-default 指向 en，分享图回退默认分享图绝对地址", () => {
    const metadata = buildDetailMetadata({
      section: "projects",
      slug: "agent-studio",
      title: "Agent Studio",
      description: "Visual workflow editor for LLM agents.",
      bodyLanguage: "en",
      coverImageKey: null,
      publishedTime: new Date("2026-11-21T00:00:00Z"),
      siteOrigin: "https://lawson-codes.dev",
      mediaBaseUrl: "https://media.lawson-codes.dev",
    });

    expect(metadata.alternates?.canonical).toBe("/en/projects/agent-studio");
    expect(metadata.alternates?.languages).toEqual({
      zh: "/zh/projects/agent-studio",
      en: "/en/projects/agent-studio",
      "x-default": "/en/projects/agent-studio",
    });
    expect(metadata.openGraph).toMatchObject({
      locale: "en_US",
      alternateLocale: ["zh_CN"],
      images: [
        {
          url: "https://lawson-codes.dev/og-default.png",
          width: 1200,
          height: 630,
          alt: "Agent Studio",
        },
      ],
    });
  });
});

describe("首页与列表页收录边界", () => {
  test("首页与默认列表可收录，包含默认分享图与双语 hreflang", () => {
    const home = buildHomeMetadata({
      locale: "en",
      title: "LAWSON",
      description: "Personal website of Lawson",
      siteOrigin: "https://lawson-codes.dev",
    });
    expect(home.alternates?.canonical).toBe("/en");
    expect(home.alternates?.languages).toEqual({
      zh: "/zh",
      en: "/en",
      "x-default": "/zh",
    });
    expect(home.robots).toEqual({ index: true, follow: true });
    expect(home.openGraph).toMatchObject({
      type: "website",
      locale: "en_US",
      alternateLocale: ["zh_CN"],
      url: "/en",
      images: [
        {
          url: "https://lawson-codes.dev/og-default.png",
          width: 1200,
          height: 630,
          alt: "LAWSON",
        },
      ],
    });

    const articlesDefault = buildListMetadata({
      locale: "zh",
      section: "articles",
      title: "文章 | LAWSON",
      description: "技术文章列表",
      hasFilterOrLoadState: false,
      siteOrigin: "https://lawson-codes.dev",
    });
    expect(articlesDefault.alternates?.canonical).toBe("/zh/articles");
    expect(articlesDefault.robots).toEqual({ index: true, follow: true });
  });

  test("带筛选或加载状态的列表不作为独立收录目标", () => {
    const filtered = buildListMetadata({
      locale: "zh",
      section: "articles",
      title: "文章 | LAWSON",
      description: "技术文章列表",
      hasFilterOrLoadState: true,
      siteOrigin: "https://lawson-codes.dev",
    });

    expect(filtered.alternates?.canonical).toBe("/zh/articles");
    expect(filtered.robots).toEqual({ index: false, follow: true });
  });
});

describe("robots.txt 动态生成与爬虫策略", () => {
  test("在运行时读取 SITE_URL 生成 sitemap，允许常规爬虫并屏蔽模型训练爬虫", async () => {
    const previousSiteUrl = process.env.SITE_URL;
    connectionMock.mockClear();
    try {
      process.env.SITE_URL = "https://lawson-codes.dev/";
      const result = await robots();
      expect(connectionMock).toHaveBeenCalledTimes(1);
      expect(result.sitemap).toBe("https://lawson-codes.dev/sitemap.xml");
      expect(result.rules).toEqual([
        {
          userAgent: "*",
          allow: "/",
          disallow: ["/admin", "/api/"],
        },
        { userAgent: "GPTBot", disallow: "/" },
        { userAgent: "Google-Extended", disallow: "/" },
        { userAgent: "ClaudeBot", disallow: "/" },
      ]);
    } finally {
      if (previousSiteUrl === undefined) delete process.env.SITE_URL;
      else process.env.SITE_URL = previousSiteUrl;
    }
  });
});
