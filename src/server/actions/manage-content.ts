"use server";

import { updateTag } from "next/cache";
import { requireSiteOwner } from "@/server/auth";
import { getPrisma } from "@/server/db";

export async function manageContent(kind: "articles" | "projects", id: string, intent: "withdraw" | "remove" | "delete") {
  await requireSiteOwner();
  if (!["articles", "projects"].includes(kind) || !["withdraw", "remove", "delete"].includes(intent) || !id) return false;
  try {
    const prisma = getPrisma();
    const where = { id, ...(intent === "withdraw" ? { status: "PUBLISHED" as const } : { featuredRank: { not: null } }) };
    const data = intent === "withdraw" ? { status: "WITHDRAWN" as const } : { featuredRank: null };
    const deleteWhere = { id, status: { in: ["DRAFT" as const, "WITHDRAWN" as const] } };
    const result = kind === "articles"
      ? intent === "delete" ? await prisma.article.deleteMany({ where: deleteWhere }) : await prisma.article.updateMany({ where, data })
      : intent === "delete" ? await prisma.project.deleteMany({ where: deleteWhere }) : await prisma.project.updateMany({ where, data });
    if (!result.count) return false;
    updateTag(kind);
    if (kind === "articles") updateTag(`article-id-${id}`);
    return true;
  } catch {
    return false;
  }
}
