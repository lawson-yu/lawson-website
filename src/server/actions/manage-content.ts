"use server";

import { updateTag } from "next/cache";
import { requireSiteOwner } from "@/server/auth";
import { getPrisma } from "@/server/db";
import { VISITOR_RECORDS_CACHE_TAG } from "@/server/visitors";

export async function manageContent(kind: "articles" | "projects", id: string, intent: "withdraw" | "remove" | "delete") {
  await requireSiteOwner();
  if (!["articles", "projects"].includes(kind) || !["withdraw", "remove", "delete"].includes(intent) || !id) return false;
  try {
    const prisma = getPrisma();
    const where = { id, ...(intent === "withdraw" ? { status: "PUBLISHED" as const } : { featuredRank: { not: null } }) };
    const data = intent === "withdraw" ? { status: "WITHDRAWN" as const } : { featuredRank: null };
    const deleteWhere = { id, status: { in: ["DRAFT" as const, "WITHDRAWN" as const] } };
    const result = await prisma.$transaction(async (transaction) => {
      const target = kind === "articles"
        ? await transaction.article.findUnique({ where: { id }, select: { featuredRank: true } })
        : await transaction.project.findUnique({ where: { id }, select: { featuredRank: true } });
      const changed = kind === "articles"
        ? intent === "delete" ? await transaction.article.deleteMany({ where: deleteWhere }) : await transaction.article.updateMany({ where, data })
        : intent === "delete" ? await transaction.project.deleteMany({ where: deleteWhere }) : await transaction.project.updateMany({ where, data });
      if (changed.count && intent !== "withdraw" && target?.featuredRank != null) {
        const args = {
          where: { status: { in: ["PUBLISHED" as const, "WITHDRAWN" as const] }, featuredRank: { not: null } },
          orderBy: [{ featuredRank: "asc" as const }, { id: "asc" as const }],
          select: { id: true, featuredRank: true },
        };
        const remaining = kind === "articles" ? await transaction.article.findMany(args) : await transaction.project.findMany(args);
        for (const [index, item] of remaining.entries()) {
          if (item.featuredRank !== index + 1) {
            const args = { where: { id: item.id }, data: { featuredRank: index + 1 } };
            if (kind === "articles") await transaction.article.updateMany(args);
            else await transaction.project.updateMany(args);
          }
        }
      }
      return changed;
    }, { isolationLevel: "Serializable" });
    if (!result.count) return false;
    updateTag(kind);
    if (intent === "delete") updateTag(VISITOR_RECORDS_CACHE_TAG);
    if (kind === "articles") updateTag(`article-id-${id}`);
    return true;
  } catch {
    return false;
  }
}
