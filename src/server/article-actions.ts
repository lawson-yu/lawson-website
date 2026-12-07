"use server";

import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { saveArticleRecord } from "@/server/article-operations";
import { updateFeaturedContentRank } from "@/server/content-lifecycle";
import {
  createContentActionResponse,
  decodeSubmittedMediaKey,
  mapPersistenceErrorMessage,
  readFeaturedRankRequest,
  readTrimmedFormText,
  readUniqueFormTextList,
  type ContentEditorActionState,
} from "@/server/content-form";
import { requireSiteOwner } from "./auth";

export type ArticleFormValues = {
  title: string;
  excerpt: string;
  bodyLanguage: string;
  body: string;
  slug: string;
  coverImageKey: string;
  tagIds: string[];
};

export type ArticleActionState = ContentEditorActionState<ArticleFormValues>;

export async function saveArticle(previousState: ArticleActionState, formData: FormData): Promise<ArticleActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const adminT = await getTranslations({ locale: "zh", namespace: "Admin" });
  const id = readTrimmedFormText(formData, "articleId");
  const intent = readTrimmedFormText(formData, "intent");
  const coverImage = decodeSubmittedMediaKey(formData, "coverImageKey");
  const values: ArticleFormValues = {
    title: readTrimmedFormText(formData, "title"),
    excerpt: readTrimmedFormText(formData, "excerpt"),
    bodyLanguage: readTrimmedFormText(formData, "bodyLanguage"),
    body: readTrimmedFormText(formData, "body"),
    slug: readTrimmedFormText(formData, "slug"),
    coverImageKey: coverImage.raw,
    tagIds: readUniqueFormTextList(formData, "tagIds"),
  };
  const respond = (kind: "error" | "success", message: string, missing?: string[]): ArticleActionState =>
    createContentActionResponse(previousState, { kind, message, missing }, values);

  if (intent !== "save" && intent !== "publish" && intent !== "withdraw") {
    return respond("error", t("articleOperationInvalid"));
  }
  if (intent !== "withdraw" && !coverImage.ok) {
    return respond("error", t("invalidCoverPath"));
  }

  const normalizedCoverImageKey = coverImage.ok ? coverImage.value ?? "" : "";
  const result = await saveArticleRecord(id, intent, { ...values, coverImageKey: normalizedCoverImageKey });
  if (result.kind === "failed") {
    return respond(
      "error",
      mapPersistenceErrorMessage(result.error, {
        uniqueViolation: t("articleSlugTaken"),
        fallback: t("articleSaveFailed"),
        targetField: "slug",
      }),
    );
  }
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
  if (result.kind === "withdrawn") return respond("success", t("articleWithdrawn"));
  if (!id) redirect(`/admin/articles/${result.articleId}`);
  return respond("success", intent === "publish" ? t("articlePublished") : t("articleSaved"));
}

export async function updateFeaturedArticle(formData: FormData) {
  await requireSiteOwner();
  const request = readFeaturedRankRequest(formData);
  if (!request) return;
  await updateFeaturedContentRank("articles", request.id, request.intent);
}
