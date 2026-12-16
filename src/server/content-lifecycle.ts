import { randomUUID } from "node:crypto";
import { buildArticleSearchText } from "@/lib/article-search";
import { ADMIN_CONTENT_PAGE_SIZE, type ContentFilters } from "@/lib/admin-content";
import { isContentLanguage, isValidSlug } from "@/lib/content-domain";
import {
  getFeaturedRankCompaction,
  getFeaturedRankUpdates,
  MAX_FEATURED_ARTICLES,
  MAX_FEATURED_PROJECTS,
  type FeaturedIntent,
} from "@/lib/featured-rank";
import { isValidExternalProjectUrl } from "@/lib/project-card-target";
import { getPrisma, retrySerializable } from "@/server/db";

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
  options?: ContentLifecycleOptions,
) {
  const tags = [CONTENT_CONFIG[kind].cacheTag];
  const invalidate = options?.invalidate ?? defaultInvalidateTags;
  await invalidate(tags);
}

type PrismaClientInstance = ReturnType<typeof getPrisma>;
type PrismaTransaction = Parameters<Parameters<PrismaClientInstance["$transaction"]>[0]>[0];
type AdminArticleRow = Awaited<ReturnType<PrismaClientInstance["article"]["findMany"]>>[number];
type AdminProjectRow = Awaited<ReturnType<PrismaClientInstance["project"]["findMany"]>>[number];
type AdminContentWhere = ReturnType<typeof buildAdminContentWhere>;
type AdminContentFindManyArgs = {
  where: AdminContentWhere;
  orderBy: Array<{ featuredRank: "asc" } | { updatedAt: "desc" } | { id: "asc" | "desc" }>;
  skip?: number;
  take?: number;
};

type ContentDelegate<Row> = {
  findFeaturedTarget: (id: string) => Promise<{
    id: string;
    status: "DRAFT" | "PUBLISHED" | "WITHDRAWN";
    featuredRank: number | null;
  } | null>;
  findFeaturedQueue: () => Promise<Array<{
    id: string;
    status: "DRAFT" | "PUBLISHED" | "WITHDRAWN";
    featuredRank: number | null;
  }>>;
  updateFeaturedRank: (id: string, featuredRank: number | null) => Promise<unknown>;
  findStatusTarget: (id: string) => Promise<{ id: string; status: "DRAFT" | "PUBLISHED" | "WITHDRAWN" } | null>;
  markWithdrawn: (id: string) => Promise<{ count: number }>;
  deleteUnpublished: (id: string) => Promise<{ count: number }>;
  countAdminContent: (where?: AdminContentWhere) => Promise<number>;
  findAdminContent: (args: AdminContentFindManyArgs) => Promise<Row[]>;
};

function getContentDelegate(
  client: PrismaClientInstance | PrismaTransaction,
  kind: "articles",
): ContentDelegate<AdminArticleRow>;
function getContentDelegate(
  client: PrismaClientInstance | PrismaTransaction,
  kind: "projects",
): ContentDelegate<AdminProjectRow>;
function getContentDelegate(
  client: PrismaClientInstance | PrismaTransaction,
  kind: ContentKind,
): ContentDelegate<AdminArticleRow> | ContentDelegate<AdminProjectRow>;
function getContentDelegate(
  client: PrismaClientInstance | PrismaTransaction,
  kind: ContentKind,
): ContentDelegate<AdminArticleRow> | ContentDelegate<AdminProjectRow> {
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
      countAdminContent: (where?: AdminContentWhere) => client.article.count(where ? { where } : undefined),
      findAdminContent: (args: AdminContentFindManyArgs) => client.article.findMany(args),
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
    countAdminContent: (where?: AdminContentWhere) => client.project.count(where ? { where } : undefined),
    findAdminContent: (args: AdminContentFindManyArgs) => client.project.findMany(args),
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
    await invalidateContentCache(kind, options);
  }
  return deleted;
}

export type ArticleSaveInput = {
  title: string;
  excerpt: string;
  bodyLanguage: string;
  body: string;
  slug: string;
  coverImageKey: string;
  tagIds: string[];
};

export type ArticlePublicationIssue = "title" | "excerpt" | "bodyLanguage" | "body" | "slug" | "validSlug";

export type ArticleSaveResult =
  | { kind: "notFound" }
  | { kind: "withdrawUnavailable" }
  | { kind: "tagsChanged" }
  | { kind: "missingFields"; missing: ArticlePublicationIssue[] }
  | { kind: "slugFixed" }
  | { kind: "withdrawn"; articleId: string }
  | { kind: "saved"; articleId: string }
  | { kind: "failed"; error: unknown };

export type ProjectPublicationIssue =
  | "name"
  | "description"
  | "type"
  | "validSlug"
  | "validExternalCardTarget"
  | "body"
  | "bodyLanguage"
  | "validExternalUrl";

export type ProjectPublicationInput = {
  name: string;
  description: string;
  type: string;
  slug: string;
  cardTarget: "INTERNAL" | "EXTERNAL";
  url: string | null;
  coverImage: string | null;
  body: string | null;
  contentLanguage: string | null;
};

export type ProjectSaveResult =
  | { kind: "notFound" }
  | { kind: "invalidPublishedEdit"; errors: ProjectPublicationIssue[] }
  | { kind: "saved"; id: string; created: boolean }
  | { kind: "failed"; error: unknown };

export type ProjectPublishResult =
  | { kind: "notFound" }
  | { kind: "invalid"; errors: ProjectPublicationIssue[] }
  | { kind: "slugTaken" }
  | { kind: "published"; id?: string; created?: boolean }
  | { kind: "failed"; error: unknown };

/**
 * 统一在 Serializable 事务中执行内容写入，并在满足条件时失效对应缓存标签。
 */
async function runContentWrite<TResult extends { kind: string }>(
  kind: ContentKind,
  options: ContentLifecycleOptions | undefined,
  shouldInvalidate: (result: NoInfer<TResult>) => boolean,
  operation: (transaction: PrismaTransaction) => Promise<TResult>,
): Promise<TResult | { kind: "failed"; error: unknown }> {
  try {
    const result = await retrySerializable(() =>
      getPrisma().$transaction(operation, { isolationLevel: "Serializable" }),
    );
    if (shouldInvalidate(result)) {
      await invalidateContentCache(kind, options);
    }
    return result;
  } catch (error) {
    return { kind: "failed", error };
  }
}

function getArticlePublicationIssues(values: ArticleSaveInput, slug: string): ArticlePublicationIssue[] {
  const missing: ArticlePublicationIssue[] = [];
  if (!values.title) missing.push("title");
  if (!values.excerpt) missing.push("excerpt");
  if (!isContentLanguage(values.bodyLanguage)) missing.push("bodyLanguage");
  if (!values.body) missing.push("body");
  if (!slug) missing.push("slug");
  else if (!isValidSlug(slug) || slug.length > 120) missing.push("validSlug");
  return missing;
}

function getProjectPublicationIssues(project: ProjectPublicationInput): ProjectPublicationIssue[] {
  const errors: ProjectPublicationIssue[] = [];
  if (!project.name.trim()) errors.push("name");
  if (!project.description.trim()) errors.push("description");
  if (!project.type.trim()) errors.push("type");
  if (!isValidSlug(project.slug)) errors.push("validSlug");
  if (project.cardTarget === "EXTERNAL") {
    if (!project.url || !isValidExternalProjectUrl(project.url)) errors.push("validExternalCardTarget");
  } else {
    if (!project.body?.trim()) errors.push("body");
    if (!isContentLanguage(project.contentLanguage)) errors.push("bodyLanguage");
    if (project.url && !isValidExternalProjectUrl(project.url)) errors.push("validExternalUrl");
  }
  return errors;
}

/**
 * 保存、发布或撤下文章，并在首次发布时冻结 slug 与 firstPublishedAt。
 */
export async function saveArticleRecord(
  id: string,
  intent: "save" | "publish" | "withdraw",
  values: ArticleSaveInput,
  options?: ContentLifecycleOptions,
): Promise<ArticleSaveResult> {
  if (intent === "withdraw") {
    try {
      const result = await withdrawContent("articles", id, options);
      if (result === "notFound") return { kind: "notFound" };
      if (result === "unavailable") return { kind: "withdrawUnavailable" };
      return { kind: "withdrawn", articleId: id };
    } catch (error) {
      return { kind: "failed", error };
    }
  }

  return runContentWrite(
    "articles",
    options,
    (result) => result.kind === "saved",
    async (transaction) => {
      const existing = id ? await transaction.article.findUnique({ where: { id } }) : null;
      if (id && !existing) return { kind: "notFound" as const };
      const validTagCount = await transaction.tag.count({ where: { id: { in: values.tagIds } } });
      if (validTagCount !== values.tagIds.length) return { kind: "tagsChanged" as const };
      const slugIsFixed = Boolean(existing?.firstPublishedAt);
      const slug = slugIsFixed ? existing?.slug ?? "" : values.slug;
      const requiredFields =
        intent === "publish" || existing?.status === "PUBLISHED" ? getArticlePublicationIssues(values, slug) : [];
      if (requiredFields.length) return { kind: "missingFields" as const, missing: requiredFields };
      if (slugIsFixed && existing?.slug && values.slug && values.slug !== existing.slug) {
        return { kind: "slugFixed" as const };
      }
      const data = {
        title: values.title,
        excerpt: values.excerpt,
        bodyLanguage: values.bodyLanguage || null,
        body: values.body,
        slug: slug || null,
        coverImageKey: values.coverImageKey || null,
        searchText: buildArticleSearchText(values),
        ...(intent === "publish"
          ? {
              status: "PUBLISHED" as const,
              firstPublishedAt: existing?.firstPublishedAt ?? new Date(),
            }
          : {}),
      };
      const article = existing
        ? await transaction.article.update({
            where: { id: existing.id },
            data: { ...data, tags: { set: values.tagIds.map((tagId) => ({ id: tagId })) } },
          })
        : await transaction.article.create({
            data: { ...data, tags: { connect: values.tagIds.map((tagId) => ({ id: tagId })) } },
          });
      return { kind: "saved" as const, articleId: article.id };
    },
  );
}

/**
 * 保存作品草稿或更新已发布作品（已发布状态下强制校验必填字段并冻结原 slug）。
 */
export async function saveProjectRecord(
  id: string,
  input: ProjectPublicationInput,
  options?: ContentLifecycleOptions,
): Promise<ProjectSaveResult> {
  const fallbackSlug = `draft-${randomUUID().slice(0, 12)}`;
  return runContentWrite(
    "projects",
    options,
    (result) => result.kind === "saved",
    async (transaction) => {
      const existing = id ? await transaction.project.findUnique({ where: { id } }) : null;
      if (id && !existing) return { kind: "notFound" as const };
      const slug = existing?.firstPublishedAt ? existing.slug : input.slug || existing?.slug || fallbackSlug;
      const project = { ...input, slug };
      if (existing?.status === "PUBLISHED") {
        const errors = getProjectPublicationIssues(project);
        if (errors.length) return { kind: "invalidPublishedEdit" as const, errors };
      }
      const saved = existing
        ? await transaction.project.update({ where: { id: existing.id }, data: project, select: { id: true } })
        : await transaction.project.create({ data: project, select: { id: true } });
      return { kind: "saved" as const, id: saved.id, created: !existing };
    },
  );
}

/**
 * 发布作品：校验卡片主入口、正文语言与 slug 唯一性，首次发布时写入 firstPublishedAt。
 */
export async function publishProjectRecord(
  id: string,
  options?: ContentLifecycleOptions,
): Promise<ProjectPublishResult> {
  return runContentWrite(
    "projects",
    options,
    (result) => result.kind === "published",
    async (transaction) => {
      const project = await transaction.project.findUnique({ where: { id } });
      if (!project) return { kind: "notFound" as const };
      const errors = getProjectPublicationIssues(project);
      if (errors.length) return { kind: "invalid" as const, errors };
      const conflict = await transaction.project.findFirst({
        where: { slug: project.slug, id: { not: project.id } },
        select: { id: true },
      });
      if (conflict) return { kind: "slugTaken" as const };
      await transaction.project.update({
        where: { id: project.id },
        data: { status: "PUBLISHED", ...(project.firstPublishedAt ? {} : { firstPublishedAt: new Date() }) },
      });
      return { kind: "published" as const };
    },
  );
}

/**
 * 在单次事务中保存表单字段并发布作品：校验发布必填项与 slug 唯一性，首次发布时冻结 firstPublishedAt。
 */
export async function saveAndPublishProjectRecord(
  id: string,
  input: ProjectPublicationInput,
  options?: ContentLifecycleOptions,
): Promise<ProjectPublishResult> {
  const fallbackSlug = `draft-${randomUUID().slice(0, 12)}`;
  return runContentWrite(
    "projects",
    options,
    (result) => result.kind === "published",
    async (transaction) => {
      const existing = id ? await transaction.project.findUnique({ where: { id } }) : null;
      if (id && !existing) return { kind: "notFound" as const };
      const slug = existing?.firstPublishedAt ? existing.slug : input.slug || existing?.slug || fallbackSlug;
      const project = { ...input, slug };
      const errors = getProjectPublicationIssues(project);
      if (errors.length) return { kind: "invalid" as const, errors };
      const conflict = await transaction.project.findFirst({
        where: { slug: project.slug, ...(existing ? { id: { not: existing.id } } : {}) },
        select: { id: true },
      });
      if (conflict) return { kind: "slugTaken" as const };
      const data = {
        ...project,
        status: "PUBLISHED" as const,
        firstPublishedAt: existing?.firstPublishedAt ?? new Date(),
      };
      const saved = existing
        ? await transaction.project.update({ where: { id: existing.id }, data, select: { id: true } })
        : await transaction.project.create({ data, select: { id: true } });
      return { kind: "published" as const, id: saved.id, created: !existing };
    },
  );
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
  const delegate = getContentDelegate(getPrisma(), kind);
  const where = buildAdminContentWhere(filters);
  const featuredOrderBy = [{ featuredRank: "asc" as const }, { id: "asc" as const }];
  const listOrderBy = [{ updatedAt: "desc" as const }, { id: "desc" as const }];

  const [total, allCount, ranked] = await Promise.all([
    delegate.countAdminContent(where),
    delegate.countAdminContent(),
    delegate.findAdminContent({ where: { featuredRank: { not: null } }, orderBy: featuredOrderBy }),
  ]);
  const pages = Math.max(1, Math.ceil(total / ADMIN_CONTENT_PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  const rows = filters.selection === "FEATURED"
    ? ranked
    : await delegate.findAdminContent({
        where,
        orderBy: listOrderBy,
        skip: (page - 1) * ADMIN_CONTENT_PAGE_SIZE,
        take: ADMIN_CONTENT_PAGE_SIZE,
      });
  return { rows, ranked, total, allCount, page, pages, pageSize: ADMIN_CONTENT_PAGE_SIZE } as
    | AdminContentPage<AdminArticleRow>
    | AdminContentPage<AdminProjectRow>;
}
