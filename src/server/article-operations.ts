import "server-only";

import { buildArticleSearchText } from "@/lib/article-search";
import { isContentLanguage } from "@/lib/content-language";
import { isValidSlug } from "@/lib/slug";
import { getPrisma, retrySerializable } from "@/server/db";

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

function missingFields(values: ArticleSaveInput, slug: string) {
  const missing: ArticlePublicationIssue[] = [];
  if (!values.title) missing.push("title");
  if (!values.excerpt) missing.push("excerpt");
  if (!isContentLanguage(values.bodyLanguage)) missing.push("bodyLanguage");
  if (!values.body) missing.push("body");
  if (!slug) missing.push("slug");
  else if (!isValidSlug(slug) || slug.length > 120) missing.push("validSlug");
  return missing;
}

export async function withdrawArticleRecord(id: string) {
  return getPrisma().$transaction(async (transaction) => {
    const article = await transaction.article.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!article) return { kind: "notFound" as const };
    if (article.status !== "PUBLISHED") return { kind: "unavailable" as const };
    const changed = await transaction.article.updateMany({ where: { id, status: "PUBLISHED" }, data: { status: "WITHDRAWN" } });
    if (!changed.count) return { kind: "unavailable" as const };
    return { kind: "withdrawn" as const };
  });
}

export async function saveArticleRecord(
  id: string,
  intent: "save" | "publish" | "withdraw",
  values: ArticleSaveInput,
): Promise<ArticleSaveResult> {
  if (intent === "withdraw") {
    try {
      const result = await withdrawArticleRecord(id);
      if (result.kind === "notFound") return result;
      if (result.kind === "unavailable") return { kind: "withdrawUnavailable" };
      return { kind: "withdrawn", articleId: id };
    } catch (error) {
      return { kind: "failed", error };
    }
  }
  try {
    return await retrySerializable(() => getPrisma().$transaction(async (transaction) => {
      const existing = id ? await transaction.article.findUnique({ where: { id } }) : null;
      if (id && !existing) return { kind: "notFound" as const };
      const validTagCount = await transaction.tag.count({ where: { id: { in: values.tagIds } } });
      if (validTagCount !== values.tagIds.length) return { kind: "tagsChanged" as const };
      const slug = existing?.firstPublishedAt ? existing.slug ?? "" : existing?.slug ?? values.slug;
      const requiredFields = intent === "publish" || existing?.status === "PUBLISHED"
        ? missingFields(values, slug)
        : [];
      if (requiredFields.length) return { kind: "missingFields" as const, missing: requiredFields };
      if (existing?.slug && values.slug && values.slug !== existing.slug) return { kind: "slugFixed" as const };
      const data = {
        title: values.title,
        excerpt: values.excerpt,
        bodyLanguage: values.bodyLanguage || null,
        body: values.body,
        coverImageKey: values.coverImageKey || null,
        searchText: buildArticleSearchText(values),
        ...(intent === "publish" ? {
          slug,
          status: "PUBLISHED" as const,
          firstPublishedAt: existing?.firstPublishedAt ?? new Date(),
        } : {}),
      };
      const article = existing
        ? await transaction.article.update({ where: { id: existing.id }, data: { ...data, tags: { set: values.tagIds.map((tagId) => ({ id: tagId })) } } })
        : await transaction.article.create({ data: { ...data, tags: { connect: values.tagIds.map((tagId) => ({ id: tagId })) } } });
      return { kind: "saved" as const, articleId: article.id };
    }, { isolationLevel: "Serializable" }));
  } catch (error) {
    return { kind: "failed", error };
  }
}
