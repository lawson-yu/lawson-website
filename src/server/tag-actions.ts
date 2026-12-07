"use server";

import { redirect } from "next/navigation";
import { requireSiteOwner } from "@/server/auth";
import { invalidateContentCache } from "@/server/content-lifecycle";
import { getPrisma } from "@/server/db";

function value(formData: FormData, name: string) {
  const item = formData.get(name);
  return typeof item === "string" ? item.trim() : "";
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

export async function manageArticleTag(formData: FormData) {
  await requireSiteOwner();

  const intent = value(formData, "intent");
  const id = value(formData, "id");
  const name = value(formData, "name");
  const prisma = getPrisma();
  const pageValue = value(formData, "page");
  const page = /^[1-9]\d*$/.test(pageValue) && Number.isSafeInteger(Number(pageValue)) ? pageValue : "1";
  const resultPath = (result: string) => `/admin/articles/tags?page=${page}&result=${result}`;

  if (intent === "create") {
    if (!name) redirect(resultPath("empty"));
    try {
      await prisma.tag.create({ data: { name } });
    } catch (error) {
      if (isUniqueViolation(error)) redirect(resultPath("duplicate"));
      throw error;
    }
    await invalidateContentCache("articles");
    redirect(resultPath("created"));
  }

  if ((intent !== "rename" && intent !== "delete") || !id) {
    redirect(resultPath("invalid"));
  }
  if (!await prisma.tag.findUnique({ where: { id }, select: { id: true } })) {
    redirect(resultPath("missing"));
  }

  if (intent === "delete") {
    await prisma.tag.delete({ where: { id } });
    await invalidateContentCache("articles");
    redirect(resultPath("removed"));
  }

  if (!name) redirect(resultPath("empty"));
  try {
    await prisma.tag.update({ where: { id }, data: { name } });
  } catch (error) {
    if (isUniqueViolation(error)) redirect(resultPath("duplicate"));
    throw error;
  }
  await invalidateContentCache("articles");
  redirect(resultPath("renamed"));
}
