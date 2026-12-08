"use server";

import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireSiteOwner } from "@/server/auth";
import {
  createContentActionResponse,
  decodeSubmittedMediaKey,
  mapPersistenceErrorMessage,
  readFeaturedRankRequest,
  readFormText,
  readOptionalFormText,
  readTrimmedFormText,
  readUniqueFormTextList,
  type ContentEditorActionState,
} from "@/server/content-form";
import {
  deleteContent,
  publishProjectRecord,
  saveArticleRecord,
  saveProjectRecord,
  updateFeaturedContentRank,
  withdrawContent,
  type ArticlePublicationIssue,
  type ContentKind,
  type ProjectPublicationIssue,
} from "@/server/content-lifecycle";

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

export type ProjectFormValues = {
  name: string;
  description: string;
  type: string;
  slug: string;
  cardTarget: string;
  url: string;
  coverImage: string;
  body: string;
  contentLanguage: string;
};

export type ProjectActionState = ContentEditorActionState<ProjectFormValues>;

export type ProjectLifecycleActionState = {
  kind: "error" | "success";
  message: string;
} | null;

type PublicationIssue = ArticlePublicationIssue | ProjectPublicationIssue;

const SHARED_PUBLICATION_LABEL_KEYS = {
  title: "articleTitle",
  name: "articleTitle",
  excerpt: "articleExcerpt",
  bodyLanguage: "bodyLanguage",
  slug: "articleSlug",
  description: "projectDescription",
  type: "projectType",
  validExternalCardTarget: "validExternalCardTarget",
  validExternalUrl: "validExternalUrl",
} as const;

const KIND_PUBLICATION_LABEL_KEYS: Record<ContentKind, { body: string; validSlug: string }> = {
  articles: { body: "articleBody", validSlug: "validArticleSlug" },
  projects: { body: "projectBody", validSlug: "validProjectSlug" },
};

async function mapPublicationIssues(kind: ContentKind, issues: ReadonlyArray<PublicationIssue>): Promise<string[]> {
  const adminT = await getTranslations({ locale: "zh", namespace: "Admin" });
  const kindKeys = KIND_PUBLICATION_LABEL_KEYS[kind];
  return issues.map((issue) => {
    if (issue === "body" || issue === "validSlug") {
      return adminT(kindKeys[issue]);
    }
    return adminT(SHARED_PUBLICATION_LABEL_KEYS[issue]);
  });
}

async function formatSlugPersistenceError(
  error: unknown,
  uniqueViolationKey: "articleSlugTaken" | "projectSlugTaken",
  fallbackKey: "articleSaveFailed" | "projectSaveFailed",
): Promise<string> {
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  return mapPersistenceErrorMessage(error, {
    uniqueViolation: t(uniqueViolationKey),
    fallback: t(fallbackKey),
    targetField: "slug",
  });
}

async function handleUpdateFeatured(kind: ContentKind, formData: FormData) {
  await requireSiteOwner();
  const request = readFeaturedRankRequest(formData);
  if (!request) return;
  await updateFeaturedContentRank(kind, request.id, request.intent);
}

/**
 * 后台列表行操作：撤下已发布内容、移出首页精选或删除草稿/已撤下内容。
 */
export async function manageContent(
  kind: ContentKind,
  id: string,
  intent: "withdraw" | "remove" | "delete",
) {
  await requireSiteOwner();
  if (!["articles", "projects"].includes(kind) || !["withdraw", "remove", "delete"].includes(intent) || !id) {
    return false;
  }
  try {
    if (intent === "withdraw") {
      return (await withdrawContent(kind, id)) === "withdrawn";
    }
    if (intent === "remove") {
      return await updateFeaturedContentRank(kind, id, "remove");
    }
    return await deleteContent(kind, id);
  } catch {
    return false;
  }
}

/**
 * 保存、发布或撤下文章。
 */
export async function saveArticle(previousState: ArticleActionState, formData: FormData): Promise<ArticleActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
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
    return respond("error", await formatSlugPersistenceError(result.error, "articleSlugTaken", "articleSaveFailed"));
  }
  if (result.kind === "notFound") return respond("error", t("articleNotFound"));
  if (result.kind === "withdrawUnavailable") return respond("error", t("articleWithdrawOnlyPublished"));
  if (result.kind === "tagsChanged") return respond("error", t("articleTagsChanged"));
  if (result.kind === "missingFields") {
    const missing = await mapPublicationIssues("articles", result.missing);
    return respond("error", t("articleMissingFields", { fields: missing.join("、") }), missing);
  }
  if (result.kind === "slugFixed") return respond("error", t("articleSlugFixed"));
  if (result.kind === "withdrawn") return respond("success", t("articleWithdrawn"));
  if (!id) redirect(`/admin/articles/${result.articleId}`);
  return respond("success", intent === "publish" ? t("articlePublished") : t("articleSaved"));
}

/**
 * 调整首页精选文章排序。
 */
export async function updateFeaturedArticle(formData: FormData) {
  await handleUpdateFeatured("articles", formData);
}

/**
 * 保存作品草稿或更新已发布作品。
 */
export async function saveProject(previousState: ProjectActionState, formData: FormData): Promise<ProjectActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const id = readTrimmedFormText(formData, "id");
  const rawCardTarget = readTrimmedFormText(formData, "cardTarget");
  const coverImage = decodeSubmittedMediaKey(formData, "coverImage");
  const values: ProjectFormValues = {
    name: readTrimmedFormText(formData, "name"),
    description: readTrimmedFormText(formData, "description"),
    type: readTrimmedFormText(formData, "type"),
    slug: readTrimmedFormText(formData, "slug"),
    cardTarget: rawCardTarget,
    url: readTrimmedFormText(formData, "url"),
    coverImage: coverImage.raw,
    body: readFormText(formData, "body"),
    contentLanguage: readTrimmedFormText(formData, "contentLanguage"),
  };
  const respond = (kind: "error" | "success", message: string, missing?: string[]): ProjectActionState =>
    createContentActionResponse(previousState, { kind, message, missing }, values);

  const cardTarget: "INTERNAL" | "EXTERNAL" | null =
    rawCardTarget === "INTERNAL" ? "INTERNAL" : rawCardTarget === "EXTERNAL" ? "EXTERNAL" : null;
  if (!cardTarget) return respond("error", t("projectCardTargetInvalid"));
  if (!coverImage.ok) return respond("error", t("invalidCoverPath"));

  const result = await saveProjectRecord(id, {
    name: values.name,
    description: values.description,
    type: values.type,
    slug: values.slug,
    cardTarget,
    url: readOptionalFormText(formData, "url"),
    coverImage: coverImage.value,
    body: readOptionalFormText(formData, "body", { trim: false }),
    contentLanguage: readOptionalFormText(formData, "contentLanguage"),
  });
  if (result.kind === "failed") {
    return respond("error", await formatSlugPersistenceError(result.error, "projectSlugTaken", "projectSaveFailed"));
  }
  if (result.kind === "notFound") return respond("error", t("projectNotFound"));
  if (result.kind === "invalidPublishedEdit") {
    const missing = await mapPublicationIssues("projects", result.errors);
    return respond("error", t("projectMissingFields", { fields: missing.join("、") }), missing);
  }
  if (result.created) redirect(`/admin/projects/${result.id}`);
  return respond("success", t("projectDraftSaved"));
}

/**
 * 发布作品。
 */
export async function publishProject(
  _previousState: ProjectLifecycleActionState,
  formData: FormData,
): Promise<ProjectLifecycleActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const result = await publishProjectRecord(readTrimmedFormText(formData, "id"));
  if (result.kind === "failed") {
    return {
      kind: "error",
      message: await formatSlugPersistenceError(result.error, "projectSlugTaken", "projectSaveFailed"),
    };
  }
  if (result.kind === "notFound") return { kind: "error", message: t("projectPublishNotFound") };
  if (result.kind === "invalid") {
    const missing = await mapPublicationIssues("projects", result.errors);
    return { kind: "error", message: t("projectPublishMissingFields", { fields: missing.join("、") }) };
  }
  if (result.kind === "slugTaken") return { kind: "error", message: t("projectRepublishSlugTaken") };
  return { kind: "success", message: t("projectPublished") };
}

/**
 * 撤下已发布作品。
 */
export async function withdrawProject(
  _previousState: ProjectLifecycleActionState,
  formData: FormData,
): Promise<ProjectLifecycleActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const result = await withdrawContent("projects", readTrimmedFormText(formData, "id"));
  if (result === "notFound") return { kind: "error", message: t("projectWithdrawNotFound") };
  if (result === "unavailable") return { kind: "error", message: t("projectWithdrawOnlyPublished") };
  return { kind: "success", message: t("projectWithdrawn") };
}

/**
 * 调整首页精选作品排序。
 */
export async function updateFeaturedProject(formData: FormData) {
  await handleUpdateFeatured("projects", formData);
}
