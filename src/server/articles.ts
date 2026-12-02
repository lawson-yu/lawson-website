import "server-only";

import { cacheTag } from "next/cache";
import {
  ARTICLE_BATCH_SIZE,
  MAX_ARTICLE_LIMIT,
  buildArticleSearchText,
  normalizeSearchQuery,
} from "@/lib/article-search";
import { resolveMediaUrl } from "@/lib/media-url";
import { getPrisma } from "./db";
import type { ContentFilters } from "@/lib/admin-content-filters";

export async function getPublishedArticles(
  tagId?: string,
  limit = ARTICLE_BATCH_SIZE,
  query?: string,
) {
  "use cache";
  cacheTag("articles");

  const prisma = getPrisma();
  const normalizedQuery = normalizeSearchQuery(query);
  const safeLimit = Math.min(Math.max(limit, ARTICLE_BATCH_SIZE), MAX_ARTICLE_LIMIT);
  const where = {
    status: "PUBLISHED" as const,
    slug: { not: null },
    firstPublishedAt: { not: null },
    ...(tagId ? { tags: { some: { id: tagId } } } : {}),
  };
  const orderBy = [{ firstPublishedAt: "desc" as const }, { id: "desc" as const }];
  const take = safeLimit + 1;

  if (!normalizedQuery) {
    return prisma.article.findMany({ where, orderBy, take, include: { tags: true } });
  }

  const [indexedArticles, legacyArticles] = await Promise.all([
    prisma.article.findMany({
      where: { ...where, searchText: { contains: normalizedQuery, mode: "insensitive" } },
      orderBy,
      take,
      include: { tags: true },
    }),
    prisma.article.findMany({
      where: { ...where, searchText: "" },
      include: { tags: true },
    }),
  ]);

  // 旧文章目前会随每次搜索扫描；数量明显增长时再增加部署时回填。
  return [
    ...indexedArticles,
    ...legacyArticles.filter((article) =>
      buildArticleSearchText(article).toLowerCase().includes(normalizedQuery.toLowerCase()),
    ),
  ]
    .sort((left, right) =>
      right.firstPublishedAt!.getTime() - left.firstPublishedAt!.getTime() ||
      (left.id > right.id ? -1 : left.id < right.id ? 1 : 0),
    )
    .slice(0, take);
}

export async function getPublishedArticleSitemapEntries() {
  "use cache";
  cacheTag("articles");

  return getPrisma().article.findMany({
    where: {
      status: "PUBLISHED",
      slug: { not: null },
      firstPublishedAt: { not: null },
    },
    select: { slug: true, bodyLanguage: true, updatedAt: true },
    orderBy: [{ firstPublishedAt: "desc" }],
  });
}

export async function getFeaturedArticles() {
  "use cache";
  cacheTag("articles");

  return getPrisma().article.findMany({
    where: {
      status: "PUBLISHED",
      slug: { not: null },
      firstPublishedAt: { not: null },
      featuredRank: { not: null },
    },
    orderBy: [{ featuredRank: "asc" }, { id: "asc" }],
    take: 5,
    select: {
      id: true,
      slug: true,
      title: true,
      excerpt: true,
      coverImageKey: true,
      firstPublishedAt: true,
      createdAt: true,
      tags: { select: { id: true, name: true } },
    },
  });
}

export async function getPublishedTags() {
  "use cache";
  cacheTag("articles");

  return getPrisma().tag.findMany({
    where: {
      articles: {
        some: {
          status: "PUBLISHED",
          slug: { not: null },
          firstPublishedAt: { not: null },
        },
      },
    },
    orderBy: { name: "asc" },
  });
}

export async function getAdminTags() {
  "use cache";
  cacheTag("articles");

  return getPrisma().tag.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { articles: true } } },
  });
}

export async function getAdminTagPage(requestedPage: number) {
  "use cache";
  cacheTag("articles");

  const prisma = getPrisma();
  const count = await prisma.tag.count();
  const pages = Math.max(1, Math.ceil(count / 10));
  const page = Math.min(requestedPage, pages);
  const tags = await prisma.tag.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (page - 1) * 10,
    take: 10,
    include: { _count: { select: { articles: true } } },
  });
  return { tags, page, pages };
}

export async function getPublishedArticle(slug: string) {
  "use cache";
  cacheTag("articles", `article-${slug}`);

  return getPrisma().article.findFirst({
    where: {
      slug,
      status: "PUBLISHED",
      firstPublishedAt: { not: null },
    },
    include: { tags: true },
  });
}

export async function isPublishedArticleSlug(slug: string) {
  const article = await getPrisma().article.findFirst({
    where: {
      slug,
      status: "PUBLISHED",
      firstPublishedAt: { not: null },
      bodyLanguage: { not: "" },
    },
    select: { id: true },
  });

  return Boolean(article);
}

export async function getAdminArticles(filters: ContentFilters) {
  "use cache";
  cacheTag("articles");
  const model = getPrisma().article;
  const where = {
    ...(filters.selection !== "FEATURED" && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(filters.selection === "FEATURED" ? { featuredRank: { not: null } } : filters.selection === "UNFEATURED" ? { featuredRank: null } : {}),
  };
  const [total, allCount, ranked] = await Promise.all([model.count({ where }), model.count(), model.findMany({ where: { featuredRank: { not: null } }, orderBy: [{ featuredRank: "asc" }, { id: "asc" }] })]);
  const page = Math.min(filters.page, Math.max(1, Math.ceil(total / 10)));
  const rows = filters.selection === "FEATURED" ? ranked : await model.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (page - 1) * 10, take: 10 });
  return { rows, ranked, total, allCount, page };
}

export async function getAdminArticle(id: string) {
  "use cache";
  cacheTag("articles", `article-id-${id}`);

  return getPrisma().article.findUnique({ where: { id }, include: { tags: true } });
}

export function getArticleImageUrl(key: string | null | undefined) {
  return resolveMediaUrl(key) ?? "";
}
