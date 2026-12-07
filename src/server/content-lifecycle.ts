import type { ContentFilters } from "@/lib/admin-content-filters";
import { ADMIN_CONTENT_PAGE_SIZE } from "@/lib/admin-content-pagination";
import {
  getFeaturedRankCompaction,
  getFeaturedRankUpdates,
  MAX_FEATURED_ARTICLES,
  MAX_FEATURED_PROJECTS,
  type FeaturedIntent,
} from "@/lib/featured-rank";
import { getPrisma, retrySerializable } from "@/server/db";
import { VISITOR_RECORDS_CACHE_TAG } from "@/server/visitors";

export const ARTICLES_CACHE_TAG = "articles";
export const PROJECTS_CACHE_TAG = "projects";

export type ContentKind = "articles" | "projects";
export type WithdrawContentResult = "withdrawn" | "notFound" | "unavailable";
export type ContentCacheInvalidator = (tags: readonly string[]) => void | Promise<void>;

export type ContentLifecycleOptions = {
  invalidate?: ContentCacheInvalidator;
};

const CONTENT_CONFIG = {
  articles: {
    cacheTag: ARTICLES_CACHE_TAG,
    featuredLimit: MAX_FEATURED_ARTICLES,
  },
  projects: {
    cacheTag: PROJECTS_CACHE_TAG,
    featuredLimit: MAX_FEATURED_PROJECTS,
  },
} as const;

async function defaultInvalidateTags(tags: readonly string[]) {
  const { updateTag } = await import("next/cache");
  for (const tag of tags) {
    updateTag(tag);
  }
}

export async function invalidateContentCache(
  kind: ContentKind,
  options?: ContentLifecycleOptions & { includeVisitors?: boolean },
) {
  const tags = options?.includeVisitors
    ? [CONTENT_CONFIG[kind].cacheTag, VISITOR_RECORDS_CACHE_TAG]
    : [CONTENT_CONFIG[kind].cacheTag];
  const invalidate = options?.invalidate ?? defaultInvalidateTags;
  await invalidate(tags);
}

type PrismaClientInstance = ReturnType<typeof getPrisma>;
type PrismaTransaction = Parameters<Parameters<PrismaClientInstance["$transaction"]>[0]>[0];

function getContentDelegate(client: PrismaClientInstance | PrismaTransaction, kind: ContentKind) {
  if (kind === "articles") {
    return {
      findFeaturedTarget: (id: string) =>
        client.article.findUnique({ where: { id }, select: { id: true, status: true, featuredRank: true } }),
      findFeaturedQueue: () =>
        client.article.findMany({
          where: { status: { in: ["PUBLISHED", "WITHDRAWN"] }, featuredRank: { not: null } },
          orderBy: [{ featuredRank: "asc" }, { id: "asc" }],
          select: { id: true, status: true, featuredRank: true },
        }),
      updateFeaturedRank: (id: string, featuredRank: number | null) =>
        client.article.update({ where: { id }, data: { featuredRank } }),
      findStatusTarget: (id: string) =>
        client.article.findUnique({ where: { id }, select: { id: true, status: true } }),
      markWithdrawn: (id: string) =>
        client.article.updateMany({ where: { id, status: "PUBLISHED" }, data: { status: "WITHDRAWN" } }),
      deleteUnpublished: (id: string) =>
        client.article.deleteMany({ where: { id, status: { in: ["DRAFT", "WITHDRAWN"] } } }),
    };
  }
  return {
    findFeaturedTarget: (id: string) =>
      client.project.findUnique({ where: { id }, select: { id: true, status: true, featuredRank: true } }),
    findFeaturedQueue: () =>
      client.project.findMany({
        where: { status: { in: ["PUBLISHED", "WITHDRAWN"] }, featuredRank: { not: null } },
        orderBy: [{ featuredRank: "asc" }, { id: "asc" }],
        select: { id: true, status: true, featuredRank: true },
      }),
    updateFeaturedRank: (id: string, featuredRank: number | null) =>
      client.project.update({ where: { id }, data: { featuredRank } }),
    findStatusTarget: (id: string) =>
      client.project.findUnique({ where: { id }, select: { id: true, status: true } }),
    markWithdrawn: (id: string) =>
      client.project.updateMany({ where: { id, status: "PUBLISHED" }, data: { status: "WITHDRAWN" } }),
    deleteUnpublished: (id: string) =>
      client.project.deleteMany({ where: { id, status: { in: ["DRAFT", "WITHDRAWN"] } } }),
  };
}

export async function updateFeaturedContentRank(
  kind: ContentKind,
  id: string,
  intent: FeaturedIntent,
  options?: ContentLifecycleOptions,
) {
  if (!id) return false;
  const changed = await retrySerializable(() =>
    getPrisma().$transaction(async (transaction) => {
      const delegate = getContentDelegate(transaction, kind);
      const target = await delegate.findFeaturedTarget(id);
      if (!target) return false;
      const featured = await delegate.findFeaturedQueue();
      const updates = getFeaturedRankUpdates(featured, target, intent, CONTENT_CONFIG[kind].featuredLimit);
      if (!updates) return false;
      for (const item of updates.updates) {
        await delegate.updateFeaturedRank(item.id, item.featuredRank);
      }
      if (updates.clearId) {
        await delegate.updateFeaturedRank(updates.clearId, null);
      }
      return true;
    }, { isolationLevel: "Serializable" }),
  );
  if (changed) {
    await invalidateContentCache(kind, options);
  }
  return changed;
}

export async function withdrawContent(
  kind: ContentKind,
  id: string,
  options?: ContentLifecycleOptions,
): Promise<WithdrawContentResult> {
  if (!id) return "notFound";
  const result = await retrySerializable(() =>
    getPrisma().$transaction(async (transaction) => {
      const delegate = getContentDelegate(transaction, kind);
      const target = await delegate.findStatusTarget(id);
      if (!target) return "notFound" as const;
      if (target.status !== "PUBLISHED") return "unavailable" as const;
      const changed = await delegate.markWithdrawn(id);
      return changed.count ? ("withdrawn" as const) : ("unavailable" as const);
    }, { isolationLevel: "Serializable" }),
  );
  if (result === "withdrawn") {
    await invalidateContentCache(kind, options);
  }
  return result;
}

export async function deleteContent(
  kind: ContentKind,
  id: string,
  options?: ContentLifecycleOptions,
) {
  if (!id) return false;
  const deleted = await retrySerializable(() =>
    getPrisma().$transaction(async (transaction) => {
      const delegate = getContentDelegate(transaction, kind);
      const target = await delegate.findFeaturedTarget(id);
      const changed = await delegate.deleteUnpublished(id);
      if (!changed.count) return false;
      if (target?.featuredRank != null) {
        const remaining = await delegate.findFeaturedQueue();
        for (const item of getFeaturedRankCompaction(remaining)) {
          await delegate.updateFeaturedRank(item.id, item.featuredRank);
        }
      }
      return true;
    }, { isolationLevel: "Serializable" }),
  );
  if (deleted) {
    await invalidateContentCache(kind, { ...options, includeVisitors: true });
  }
  return deleted;
}

function buildAdminContentWhere(filters: ContentFilters) {
  return {
    ...(filters.selection !== "FEATURED" && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(filters.selection === "FEATURED"
      ? { featuredRank: { not: null } }
      : filters.selection === "UNFEATURED"
        ? { featuredRank: null }
        : {}),
  };
}

type AdminArticleRow = Awaited<ReturnType<PrismaClientInstance["article"]["findMany"]>>[number];
type AdminProjectRow = Awaited<ReturnType<PrismaClientInstance["project"]["findMany"]>>[number];

export type AdminContentPage<Row> = {
  rows: Row[];
  ranked: Row[];
  total: number;
  allCount: number;
  page: number;
  pages: number;
  pageSize: number;
};

export async function queryAdminContentPage(
  kind: "articles",
  filters: ContentFilters,
): Promise<AdminContentPage<AdminArticleRow>>;
export async function queryAdminContentPage(
  kind: "projects",
  filters: ContentFilters,
): Promise<AdminContentPage<AdminProjectRow>>;
export async function queryAdminContentPage(
  kind: ContentKind,
  filters: ContentFilters,
): Promise<AdminContentPage<AdminArticleRow> | AdminContentPage<AdminProjectRow>> {
  const prisma = getPrisma();
  const where = buildAdminContentWhere(filters);
  const featuredOrderBy = [{ featuredRank: "asc" as const }, { id: "asc" as const }];
  const listOrderBy = [{ updatedAt: "desc" as const }, { id: "desc" as const }];

  if (kind === "articles") {
    const [total, allCount, ranked] = await Promise.all([
      prisma.article.count({ where }),
      prisma.article.count(),
      prisma.article.findMany({ where: { featuredRank: { not: null } }, orderBy: featuredOrderBy }),
    ]);
    const pages = Math.max(1, Math.ceil(total / ADMIN_CONTENT_PAGE_SIZE));
    const page = Math.min(filters.page, pages);
    const rows = filters.selection === "FEATURED"
      ? ranked
      : await prisma.article.findMany({
          where,
          orderBy: listOrderBy,
          skip: (page - 1) * ADMIN_CONTENT_PAGE_SIZE,
          take: ADMIN_CONTENT_PAGE_SIZE,
        });
    return { rows, ranked, total, allCount, page, pages, pageSize: ADMIN_CONTENT_PAGE_SIZE };
  }

  const [total, allCount, ranked] = await Promise.all([
    prisma.project.count({ where }),
    prisma.project.count(),
    prisma.project.findMany({ where: { featuredRank: { not: null } }, orderBy: featuredOrderBy }),
  ]);
  const pages = Math.max(1, Math.ceil(total / ADMIN_CONTENT_PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  const rows = filters.selection === "FEATURED"
    ? ranked
    : await prisma.project.findMany({
        where,
        orderBy: listOrderBy,
        skip: (page - 1) * ADMIN_CONTENT_PAGE_SIZE,
        take: ADMIN_CONTENT_PAGE_SIZE,
      });
  return { rows, ranked, total, allCount, page, pages, pageSize: ADMIN_CONTENT_PAGE_SIZE };
}
