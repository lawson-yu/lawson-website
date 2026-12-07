"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { FeaturedIntent } from "@/lib/featured-rank";
import { publishProjectRecord, saveProjectRecord } from "@/server/project-operations";
import { updateFeaturedContentRank, withdrawContent } from "@/server/content-lifecycle";
import { normalizeSubmittedMediaKey } from "@/lib/media-url";
import { requireSiteOwner } from "@/server/auth";

export type ProjectActionState = {
  kind: "error" | "success";
  message: string;
} | null;

function readText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

async function publicationLabels() {
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  return {
    name: t("articleTitle"), description: t("projectDescription"), type: t("projectType"),
    validSlug: t("validProjectSlug"), validExternalCardTarget: t("validExternalCardTarget"),
    body: t("projectBody"), bodyLanguage: t("bodyLanguage"), validExternalUrl: t("validExternalUrl"),
  };
}

async function projectActionError(error: unknown): Promise<ProjectActionState> {
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  return { kind: "error", message: typeof error === "object" && error !== null && "code" in error && error.code === "P2002" ? t("projectSlugTaken") : t("projectSaveFailed") };
}

export async function saveProject(_previousState: ProjectActionState, formData: FormData): Promise<ProjectActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const rawCardTarget = readText(formData, "cardTarget");
  const cardTarget: "INTERNAL" | "EXTERNAL" | null = rawCardTarget === "INTERNAL" ? "INTERNAL" : rawCardTarget === "EXTERNAL" ? "EXTERNAL" : null;
  if (!cardTarget) return { kind: "error", message: t("projectCardTargetInvalid") };
  const rawCover = readText(formData, "coverImage").trim();
  const coverImage = normalizeSubmittedMediaKey(rawCover);
  if (rawCover && !coverImage) return { kind: "error", message: t("invalidCoverPath") };
  const input = {
    name: readText(formData, "name").trim(), description: readText(formData, "description").trim(),
    type: readText(formData, "type").trim(), slug: readText(formData, "slug").trim(), cardTarget,
    url: readText(formData, "url").trim() || null, coverImage, body: readText(formData, "body") || null,
    contentLanguage: readText(formData, "contentLanguage").trim() || null,
  };
  const result = await saveProjectRecord(readText(formData, "id").trim(), input);
  if (result.kind === "failed") return projectActionError(result.error);
  if (result.kind === "notFound") return { kind: "error", message: t("projectNotFound") };
  if (result.kind === "invalidPublishedEdit") {
    const labels = await publicationLabels();
    return { kind: "error", message: t("projectMissingFields", { fields: result.errors.map((issue) => labels[issue]).join("、") }) };
  }
  if (result.created) redirect(`/admin/projects/${result.id}`);
  return { kind: "success", message: t("projectDraftSaved") };
}

export async function publishProject(_previousState: ProjectActionState, formData: FormData): Promise<ProjectActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const result = await publishProjectRecord(readText(formData, "id").trim());
  if (result.kind === "failed") return projectActionError(result.error);
  if (result.kind === "notFound") return { kind: "error", message: t("projectPublishNotFound") };
  if (result.kind === "invalid") {
    const labels = await publicationLabels();
    return { kind: "error", message: t("projectPublishMissingFields", { fields: result.errors.map((issue) => labels[issue]).join("、") }) };
  }
  if (result.kind === "slugTaken") return { kind: "error", message: t("projectRepublishSlugTaken") };
  return { kind: "success", message: t("projectPublished") };
}

export async function withdrawProject(_previousState: ProjectActionState, formData: FormData): Promise<ProjectActionState> {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "AdminActions" });
  const result = await withdrawContent("projects", readText(formData, "id").trim());
  if (result === "notFound") return { kind: "error", message: t("projectWithdrawNotFound") };
  if (result === "unavailable") return { kind: "error", message: t("projectWithdrawOnlyPublished") };
  return { kind: "success", message: t("projectWithdrawn") };
}

export async function updateFeaturedProject(formData: FormData) {
  await requireSiteOwner();
  const id = readText(formData, "id").trim();
  const rawIntent = readText(formData, "intent").trim();
  if (!id || !["add", "remove", "up", "down"].includes(rawIntent)) return;
  await updateFeaturedContentRank("projects", id, rawIntent as FeaturedIntent);
}
