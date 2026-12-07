"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { publishProjectRecord, saveProjectRecord } from "@/server/project-operations";
import { updateFeaturedContentRank, withdrawContent } from "@/server/content-lifecycle";
import {
  createContentActionResponse,
  decodeSubmittedMediaKey,
  mapPersistenceErrorMessage,
  readFeaturedRankRequest,
  readFormText,
  readOptionalFormText,
  readTrimmedFormText,
  type ContentEditorActionState,
} from "@/server/content-form";
import { requireSiteOwner } from "@/server/auth";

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

async function publicationLabels() {
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  return {
    name: t("articleTitle"),
    description: t("projectDescription"),
    type: t("projectType"),
    validSlug: t("validProjectSlug"),
    validExternalCardTarget: t("validExternalCardTarget"),
    body: t("projectBody"),
    bodyLanguage: t("bodyLanguage"),
    validExternalUrl: t("validExternalUrl"),
  };
}

async function projectPersistenceErrorMessage(error: unknown): Promise<string> {
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  return mapPersistenceErrorMessage(error, {
    uniqueViolation: t("projectSlugTaken"),
    fallback: t("projectSaveFailed"),
    targetField: "slug",
  });
}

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

  const input = {
    name: values.name,
    description: values.description,
    type: values.type,
    slug: values.slug,
    cardTarget,
    url: readOptionalFormText(formData, "url"),
    coverImage: coverImage.value,
    body: readOptionalFormText(formData, "body", { trim: false }),
    contentLanguage: readOptionalFormText(formData, "contentLanguage"),
  };

  const result = await saveProjectRecord(id, input);
  if (result.kind === "failed") return respond("error", await projectPersistenceErrorMessage(result.error));
  if (result.kind === "notFound") return respond("error", t("projectNotFound"));
  if (result.kind === "invalidPublishedEdit") {
    const labels = await publicationLabels();
    const missing = result.errors.map((issue) => labels[issue]);
    return respond("error", t("projectMissingFields", { fields: missing.join("、") }), missing);
  }
  if (result.created) redirect(`/admin/projects/${result.id}`);
  return respond("success", t("projectDraftSaved"));
}

export async function publishProject(
  _previousState: ProjectLifecycleActionState,
  formData: FormData,
): Promise<ProjectLifecycleActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const result = await publishProjectRecord(readTrimmedFormText(formData, "id"));
  if (result.kind === "failed") return { kind: "error", message: await projectPersistenceErrorMessage(result.error) };
  if (result.kind === "notFound") return { kind: "error", message: t("projectPublishNotFound") };
  if (result.kind === "invalid") {
    const labels = await publicationLabels();
    return { kind: "error", message: t("projectPublishMissingFields", { fields: result.errors.map((issue) => labels[issue]).join("、") }) };
  }
  if (result.kind === "slugTaken") return { kind: "error", message: t("projectRepublishSlugTaken") };
  return { kind: "success", message: t("projectPublished") };
}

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

export async function updateFeaturedProject(formData: FormData) {
  await requireSiteOwner();
  const request = readFeaturedRankRequest(formData);
  if (!request) return;
  await updateFeaturedContentRank("projects", request.id, request.intent);
}
