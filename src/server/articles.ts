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
import { ADMIN_CONTENT_PAGE_SIZE } from "@/lib/admin-content-pagination";
import type { ContentFilters } from "@/lib/admin-content-filters";
import { MAX_FEATURED_ARTICLES } from "@/lib/featured-rank";
import { isValidSlug } from "@/lib/slug";
import { ARTICLES_CACHE_TAG, queryAdminContentPage } from "./content-lifecycle";

function isValidPublishedArticleSlug(slug: string | null | undefined): slug is string {
  return Boolean(slug && slug.length <= 120 && isValidSlug(slug));
}

/**
 * 公开文章详情与列表共用的最小准入过滤条件（需配合 isValidPublishedArticleSlug 复核 slug 格式）。
 */
export function publishedArticleDetailWhere() {
  return {
    status: "PUBLISHED" as const,
    slug: { not: "" },
    firstPublishedAt: { not: null },
    bodyLanguage: { in: ["zh", "en"] },
  };
}

export async function getPublishedArticles(
  tagId?: string,
  limit = ARTICLE_BATCH_SIZE,
  query?: string,
) {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);

  const prisma = getPrisma();
  const normalizedQuery = normalizeSearchQuery(query);
  const safeLimit = Math.min(Math.max(limit, ARTICLE_BATCH_SIZE), MAX_ARTICLE_LIMIT);
  const where = {
    ...publishedArticleDetailWhere(),
    ...(tagId ? { tags: { some: { id: tagId } } } : {}),
  };
  const orderBy = [{ firstPublishedAt: "desc" as const }, { id: "desc" as const }];
  const take = safeLimit + 1;

  if (!normalizedQuery) {
    const articles = [];
    let skip = 0;
    let batch;
    do {
      batch = await prisma.article.findMany({ where, orderBy, skip, take, include: { tags: true } });
      articles.push(...batch.filter((article) => isValidPublishedArticleSlug(article.slug)));
      skip += batch.length;
    } while (articles.length < take && batch.length === take);
    return articles.slice(0, take);
  }

  const indexedArticles = [];
  let indexedSkip = 0;
  let indexedBatch;
  do {
    indexedBatch = await prisma.article.findMany({
      where: { ...where, searchText: { contains: normalizedQuery, mode: "insensitive" } },
      orderBy,
      skip: indexedSkip,
      take,
      include: { tags: true },
    });
    indexedArticles.push(...indexedBatch.filter((article) => isValidPublishedArticleSlug(article.slug)));
    indexedSkip += indexedBatch.length;
  } while (indexedArticles.length < take && indexedBatch.length === take);
  const legacyArticles = await prisma.article.findMany({
    where: { ...where, searchText: "" },
    include: { tags: true },
  });

  // 旧文章目前会随每次搜索扫描；数量明显增长时再增加部署时回填。
  return [
    ...indexedArticles,
    ...legacyArticles.filter((article) =>
      isValidPublishedArticleSlug(article.slug) &&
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
  cacheTag(ARTICLES_CACHE_TAG);

  return getPrisma().article.findMany({
    where: publishedArticleDetailWhere(),
    select: { slug: true, bodyLanguage: true, updatedAt: true },
    orderBy: [{ firstPublishedAt: "desc" }],
  }).then((entries) => entries.filter((entry) => isValidPublishedArticleSlug(entry.slug)));
}

export async function getFeaturedArticles() {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);

  return getPrisma().article.findMany({
    where: {
      ...publishedArticleDetailWhere(),
      featuredRank: { not: null },
    },
    orderBy: [{ featuredRank: "asc" }, { id: "asc" }],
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
  }).then((articles) => articles
    .filter((article) => isValidPublishedArticleSlug(article.slug))
    .slice(0, MAX_FEATURED_ARTICLES));
}

export async function getPublishedTags() {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);

  const tags = await getPrisma().tag.findMany({
    where: {
      articles: {
        some: publishedArticleDetailWhere(),
      },
    },
    orderBy: { name: "asc" },
    include: {
      articles: {
        where: publishedArticleDetailWhere(),
        select: { slug: true },
      },
    },
  });
  return tags
    .filter((tag) => tag.articles.some((article) => isValidPublishedArticleSlug(article.slug)))
    .map((tag) => {
      const { articles, ...publicTag } = tag;
      void articles;
      return publicTag;
    });
}

export async function getAdminTags() {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);

  return getPrisma().tag.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { articles: true } } },
  });
}

export async function getAdminTagPage(requestedPage: number) {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);

  const prisma = getPrisma();
  const count = await prisma.tag.count();
  const pages = Math.max(1, Math.ceil(count / ADMIN_CONTENT_PAGE_SIZE));
  const page = Math.min(requestedPage, pages);
  const tags = await prisma.tag.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (page - 1) * ADMIN_CONTENT_PAGE_SIZE,
    take: ADMIN_CONTENT_PAGE_SIZE,
    include: { _count: { select: { articles: true } } },
  });
  return { tags, page, pages };
}

export async function getPublishedArticle(slug: string) {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);
  if (!isValidPublishedArticleSlug(slug)) return null;

  const article = await getPrisma().article.findFirst({
    where: { ...publishedArticleDetailWhere(), slug },
    include: { tags: true },
  });
  // 运行时收窄：publishedArticleDetailWhere 已约束这些字段非空，在此兜底以向调用方提供强类型
  if (
    !article ||
    !article.slug ||
    !article.firstPublishedAt ||
    (article.bodyLanguage !== "zh" && article.bodyLanguage !== "en")
  ) {
    return null;
  }

  return {
    ...article,
    slug: article.slug,
    firstPublishedAt: article.firstPublishedAt,
    bodyLanguage: article.bodyLanguage,
  };
}

export async function isPublishedArticleSlug(slug: string) {
  if (!isValidPublishedArticleSlug(slug)) return false;
  const article = await getPrisma().article.findFirst({
    where: { ...publishedArticleDetailWhere(), slug },
    select: { id: true },
  });

  return Boolean(article);
}

export async function getAdminArticles(filters: ContentFilters) {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);
  return queryAdminContentPage("articles", filters);
}

export async function getAdminArticle(id: string) {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);

  return getPrisma().article.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      excerpt: true,
      bodyLanguage: true,
      body: true,
      slug: true,
      coverImageKey: true,
      status: true,
      firstPublishedAt: true,
      featuredRank: true,
      tags: { select: { id: true, name: true } },
    },
  });
}

export function getArticleImageUrl(key: string | null | undefined) {
  return resolveMediaUrl(key) ?? "";
}

export async function getPublishedArticleFeedEntries() {
  "use cache";
  cacheTag(ARTICLES_CACHE_TAG);

  const articles = await getPrisma().article.findMany({
    where: publishedArticleDetailWhere(),
    select: { id: true, slug: true, title: true, excerpt: true, bodyLanguage: true, firstPublishedAt: true },
  });
  return articles.filter((article) => isValidPublishedArticleSlug(article.slug));
}
