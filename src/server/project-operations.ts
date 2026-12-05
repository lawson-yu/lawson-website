import "server-only";

import { randomUUID } from "node:crypto";
import { isContentLanguage } from "@/lib/content-language";
import { isValidSlug } from "@/lib/slug";
import { isValidExternalProjectUrl } from "@/lib/project-card-target";
import { getPrisma, retrySerializable } from "@/server/db";

type ProjectPublicationIssue =
  | "name" | "description" | "type" | "validSlug"
  | "validExternalCardTarget" | "body" | "bodyLanguage" | "validExternalUrl";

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

function publicationErrors(project: ProjectPublicationInput) {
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

export async function saveProjectRecord(id: string, input: ProjectPublicationInput) {
  const fallbackSlug = `draft-${randomUUID().slice(0, 12)}`;
  try {
    return await retrySerializable(() => getPrisma().$transaction(async (transaction) => {
      const existing = id ? await transaction.project.findUnique({ where: { id } }) : null;
      if (id && !existing) return { kind: "notFound" as const };
      const slug = existing?.firstPublishedAt ? existing.slug : input.slug || existing?.slug || fallbackSlug;
      const project = { ...input, slug };
      if (existing?.status === "PUBLISHED") {
        const errors = publicationErrors(project);
        if (errors.length) return { kind: "invalidPublishedEdit" as const, errors };
      }
      const saved = existing
        ? await transaction.project.update({ where: { id: existing.id }, data: project, select: { id: true } })
        : await transaction.project.create({ data: project, select: { id: true } });
      return { kind: "saved" as const, id: saved.id, created: !existing };
    }, { isolationLevel: "Serializable" }));
  } catch (error) {
    return { kind: "failed" as const, error };
  }
}

export async function publishProjectRecord(id: string) {
  try {
    return await retrySerializable(() => getPrisma().$transaction(async (transaction) => {
      const project = await transaction.project.findUnique({ where: { id } });
      if (!project) return { kind: "notFound" as const };
      const errors = publicationErrors(project);
      if (errors.length) return { kind: "invalid" as const, errors };
      const conflict = await transaction.project.findFirst({ where: { slug: project.slug, id: { not: project.id } }, select: { id: true } });
      if (conflict) return { kind: "slugTaken" as const };
      await transaction.project.update({ where: { id: project.id }, data: { status: "PUBLISHED", ...(project.firstPublishedAt ? {} : { firstPublishedAt: new Date() }) } });
      return { kind: "published" as const };
    }, { isolationLevel: "Serializable" }));
  } catch (error) {
    return { kind: "failed" as const, error };
  }
}

export async function withdrawProjectRecord(id: string) {
  return getPrisma().$transaction(async (transaction) => {
    const project = await transaction.project.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!project) return "notFound" as const;
    if (project.status !== "PUBLISHED") return "unavailable" as const;
    const changed = await transaction.project.updateMany({ where: { id, status: "PUBLISHED" }, data: { status: "WITHDRAWN" } });
    return changed.count ? "withdrawn" as const : "unavailable" as const;
  });
}
