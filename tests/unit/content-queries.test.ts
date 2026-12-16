import { beforeEach, describe, expect, test, vi } from "vitest";
import { ARTICLE_BATCH_SIZE } from "@/lib/article-search";

const { cacheTagMock, articleFindManyMock, articleFindFirstMock, projectFindFirstMock, queryAdminContentPageMock } =
  vi.hoisted(() => ({
    cacheTagMock: vi.fn(),
    articleFindManyMock: vi.fn(),
    articleFindFirstMock: vi.fn(),
    projectFindFirstMock: vi.fn(),
    queryAdminContentPageMock: vi.fn(),
  }));

vi.mock("next/cache", () => ({
  cacheTag: cacheTagMock,
}));

vi.mock("@/server/db", () => ({
  getPrisma: () => ({
    article: {
      findMany: articleFindManyMock,
      findFirst: articleFindFirstMock,
    },
    project: {
      findFirst: projectFindFirstMock,
    },
  }),
}));

vi.mock("@/server/content-lifecycle", () => ({
  ARTICLES_CACHE_TAG: "articles",
  PROJECTS_CACHE_TAG: "projects",
  queryAdminContentPage: queryAdminContentPageMock,
}));

import { getAdminArticles, getPublishedArticle, getPublishedArticles } from "@/server/articles";
import { getAdminProjects, getPublishedProject } from "@/server/projects";

function makeArticle(overrides: Record<string, unknown> = {}) {
  return {
    id: "art-1",
    slug: "valid-article",
    title: "Valid Article",
    excerpt: "Excerpt",
    bodyLanguage: "zh",
    body: "Body content",
    coverImageKey: null,
    searchText: "Valid Article Excerpt Body content",
    status: "PUBLISHED",
    featuredRank: null,
    firstPublishedAt: new Date("2026-01-10T00:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-10T00:00:00Z"),
    tags: [],
    ...overrides,
  };
}

function makeProject(overrides: Record<string, unknown> = {}) {
  return {
    id: "proj-1",
    slug: "valid-project",
    name: "Valid Project",
    description: "Description",
    type: "Web",
    body: "Project body",
    contentLanguage: "en",
    cardTarget: "INTERNAL",
    status: "PUBLISHED",
    url: null,
    coverImage: null,
    featuredRank: null,
    firstPublishedAt: new Date("2026-01-10T00:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-10T00:00:00Z"),
    ...overrides,
  };
}

describe("content queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("getPublishedArticles 分批拉取并过滤非法 slug，按 take 截断", async () => {
    const take = ARTICLE_BATCH_SIZE + 1;
    const firstBatch = [
      makeArticle({ id: "a1", slug: "valid-1" }),
      makeArticle({ id: "a2", slug: "Invalid_Slug" }),
      makeArticle({ id: "a3", slug: "valid-2" }),
      makeArticle({ id: "a4", slug: "" }),
      makeArticle({ id: "a5", slug: "valid-3" }),
      makeArticle({ id: "a6", slug: "a".repeat(121) }),
      makeArticle({ id: "a7", slug: "valid-4" }),
    ];
    const secondBatch = [
      makeArticle({ id: "a8", slug: "valid-5" }),
      makeArticle({ id: "a9", slug: "valid-6" }),
      makeArticle({ id: "a10", slug: "valid-7" }),
      makeArticle({ id: "a11", slug: "valid-8" }),
    ];

    articleFindManyMock.mockResolvedValueOnce(firstBatch).mockResolvedValueOnce(secondBatch);

    const result = await getPublishedArticles("tag-1", 1);

    expect(cacheTagMock).toHaveBeenCalledWith("articles");
    expect(articleFindManyMock).toHaveBeenCalledTimes(2);
    expect(articleFindManyMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ skip: 0, take }),
    );
    expect(articleFindManyMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ skip: firstBatch.length, take }),
    );
    expect(result.map((item) => item.slug)).toEqual([
      "valid-1",
      "valid-2",
      "valid-3",
      "valid-4",
      "valid-5",
      "valid-6",
      "valid-7",
    ]);
  });

  test("getPublishedArticles 搜索分支合并索引命中与 searchText 为空的旧文章并排序", async () => {
    const indexedOlder = makeArticle({
      id: "art-indexed",
      slug: "indexed-article",
      firstPublishedAt: new Date("2026-01-05T00:00:00Z"),
    });
    const legacyNewer = makeArticle({
      id: "art-legacy-hit",
      slug: "legacy-hit",
      title: "Legacy Needle Post",
      body: "Contains NeedleToken in markdown",
      searchText: "",
      firstPublishedAt: new Date("2026-01-12T00:00:00Z"),
    });
    const legacyInvalidSlug = makeArticle({
      id: "art-legacy-bad-slug",
      slug: "Invalid Slug",
      title: "NeedleToken",
      searchText: "",
      firstPublishedAt: new Date("2026-01-15T00:00:00Z"),
    });
    const legacyMiss = makeArticle({
      id: "art-legacy-miss",
      slug: "legacy-miss",
      title: "Unrelated",
      body: "No match",
      searchText: "",
      firstPublishedAt: new Date("2026-01-16T00:00:00Z"),
    });

    articleFindManyMock
      .mockResolvedValueOnce([indexedOlder])
      .mockResolvedValueOnce([legacyNewer, legacyInvalidSlug, legacyMiss]);

    const result = await getPublishedArticles(undefined, ARTICLE_BATCH_SIZE, "  needletoken  ");

    expect(articleFindManyMock).toHaveBeenCalledTimes(2);
    expect(articleFindManyMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          searchText: { contains: "needletoken", mode: "insensitive" },
        }),
      }),
    );
    expect(articleFindManyMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          searchText: "",
        }),
      }),
    );
    expect(result.map((item) => item.slug)).toEqual(["legacy-hit", "indexed-article"]);
  });

  test("getPublishedArticle 在非法 slug 或详情字段不满足收窄条件时返回 null", async () => {
    expect(await getPublishedArticle("Bad_Slug")).toBeNull();
    expect(articleFindFirstMock).not.toHaveBeenCalled();

    articleFindFirstMock.mockResolvedValueOnce(makeArticle({ firstPublishedAt: null }));
    expect(await getPublishedArticle("valid-article")).toBeNull();

    articleFindFirstMock.mockResolvedValueOnce(makeArticle({ bodyLanguage: "fr" }));
    expect(await getPublishedArticle("valid-article")).toBeNull();

    articleFindFirstMock.mockResolvedValueOnce(makeArticle({ bodyLanguage: "en" }));
    const valid = await getPublishedArticle("valid-article");
    expect(valid?.bodyLanguage).toBe("en");
    expect(valid?.slug).toBe("valid-article");
  });

  test("getPublishedProject 在非法 slug 或详情字段不满足收窄条件时返回 null", async () => {
    expect(await getPublishedProject("Bad_Slug")).toBeNull();
    expect(projectFindFirstMock).not.toHaveBeenCalled();

    projectFindFirstMock.mockResolvedValueOnce(makeProject({ body: "" }));
    expect(await getPublishedProject("valid-project")).toBeNull();

    projectFindFirstMock.mockResolvedValueOnce(makeProject({ contentLanguage: "ja" }));
    expect(await getPublishedProject("valid-project")).toBeNull();

    projectFindFirstMock.mockResolvedValueOnce(makeProject({ contentLanguage: "zh" }));
    const valid = await getPublishedProject("valid-project");
    expect(valid?.contentLanguage).toBe("zh");
    expect(valid?.body).toBe("Project body");
  });

  test("getAdminArticles 与 getAdminProjects 保持各自的缓存标签并转发分页查询", async () => {
    const filters = { page: 2, status: "ALL" as const, selection: "ALL" as const, query: "" };
    queryAdminContentPageMock.mockResolvedValue({ rows: [], ranked: [], total: 0, allCount: 0, page: 1, pages: 1, pageSize: 20 });

    await getAdminArticles(filters);
    expect(cacheTagMock).toHaveBeenCalledWith("articles");
    expect(queryAdminContentPageMock).toHaveBeenCalledWith("articles", filters);

    await getAdminProjects(filters);
    expect(cacheTagMock).toHaveBeenCalledWith("projects");
    expect(queryAdminContentPageMock).toHaveBeenCalledWith("projects", filters);
  });
});
