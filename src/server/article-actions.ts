"use server";

import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { normalizeSubmittedMediaKey } from "@/lib/media-url";
import type { FeaturedIntent } from "@/lib/featured-rank";
import { invalidateArticles, updateFeaturedArticleRank } from "@/server/articles";
import { saveArticleRecord } from "@/server/article-operations";
import { requireSiteOwner } from "./auth";

export type ArticleActionState = {
  revision: number;
  kind?: "error" | "success";
  message?: string;
  missing?: string[];
  values: {
    title?: string;
    excerpt?: string;
    bodyLanguage?: string;
    body?: string;
    slug?: string;
    coverImageKey?: string;
    tagIds?: string[];
  };
};

function value(formData: FormData, name: string) {
  const result = formData.get(name);
  return typeof result === "string" ? result.trim() : "";
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

export async function saveArticle(previousState: ArticleActionState, formData: FormData): Promise<ArticleActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const adminT = await getTranslations({ locale: "zh", namespace: "Admin" });
  const id = value(formData, "articleId");
  const intent = value(formData, "intent");
  const values = {
    title: value(formData, "title"), excerpt: value(formData, "excerpt"),
    bodyLanguage: value(formData, "bodyLanguage"), body: value(formData, "body"),
    slug: value(formData, "slug"), coverImageKey: value(formData, "coverImageKey"),
    tagIds: [...new Set(formData.getAll("tagIds").filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean))],
  };
  const respond = (kind: "error" | "success", message: string, missing?: string[]): ArticleActionState => ({
    revision: previousState.revision + 1, kind, message, ...(missing ? { missing } : {}), values,
  });
  if (intent !== "save" && intent !== "publish" && intent !== "withdraw") return respond("error", t("articleOperationInvalid"));
  const normalizedCoverImageKey = normalizeSubmittedMediaKey(values.coverImageKey);
  if (intent !== "withdraw" && values.coverImageKey && !normalizedCoverImageKey) return respond("error", t("invalidCoverPath"));
  const result = await saveArticleRecord(id, intent, { ...values, coverImageKey: normalizedCoverImageKey ?? "" });
  if (result.kind === "failed") return respond("error", isUniqueViolation(result.error) ? t("articleSlugTaken") : t("articleSaveFailed"));
  if (result.kind === "notFound") return respond("error", t("articleNotFound"));
  if (result.kind === "withdrawUnavailable") return respond("error", t("articleWithdrawOnlyPublished"));
  if (result.kind === "tagsChanged") return respond("error", t("articleTagsChanged"));
  if (result.kind === "missingFields") {
    const labels = {
      title: adminT("articleTitle"),
      excerpt: adminT("articleExcerpt"),
      bodyLanguage: adminT("bodyLanguage"),
      body: adminT("articleBody"),
      slug: adminT("articleSlug"),
      validSlug: adminT("validArticleSlug"),
    };
    const missing = result.missing.map((issue) => labels[issue]);
    return respond("error", t("articleMissingFields", { fields: missing.join("、") }), missing);
  }
  if (result.kind === "slugFixed") return respond("error", t("articleSlugFixed"));
  invalidateArticles();
  if (result.kind === "withdrawn") return respond("success", t("articleWithdrawn"));
  if (!id) redirect(`/admin/articles/${result.articleId}`);
  return respond("success", intent === "publish" ? t("articlePublished") : t("articleSaved"));
}

export async function updateFeaturedArticle(formData: FormData) {
  await requireSiteOwner();
  const id = value(formData, "id");
  const rawIntent = value(formData, "intent");
  if (!id || !["add", "remove", "up", "down"].includes(rawIntent)) return;
  if (await updateFeaturedArticleRank(id, rawIntent as FeaturedIntent)) invalidateArticles();
}
