"use server";

import { updateTag } from "next/cache";
import { requireSiteOwner } from "@/server/auth";
import { invalidateArticles } from "@/server/articles";
import { invalidateProjects } from "@/server/projects";
import { getPrisma } from "@/server/db";
import { getFeaturedRankCompaction } from "@/lib/featured-rank";
import { withdrawArticleRecord } from "@/server/article-operations";
import { withdrawProjectRecord } from "@/server/project-operations";
import { VISITOR_RECORDS_CACHE_TAG } from "@/server/visitors";

export async function manageContent(kind: "articles" | "projects", id: string, intent: "withdraw" | "remove" | "delete") {
  await requireSiteOwner();
  if (!["articles", "projects"].includes(kind) || !["withdraw", "remove", "delete"].includes(intent) || !id) return false;
  if (intent === "withdraw") {
    try {
      if (kind === "articles") {
        const result = await withdrawArticleRecord(id);
        if (result.kind !== "withdrawn") return false;
        invalidateArticles();
        return true;
      }
      const result = await withdrawProjectRecord(id);
      if (result !== "withdrawn") return false;
      invalidateProjects();
      return true;
    } catch {
      return false;
    }
  }
  try {
    const prisma = getPrisma();
    const where = { id, featuredRank: { not: null } };
    const data = { featuredRank: null };
    const deleteWhere = { id, status: { in: ["DRAFT" as const, "WITHDRAWN" as const] } };
    const result = await prisma.$transaction(async (transaction) => {
      const target = kind === "articles"
        ? await transaction.article.findUnique({ where: { id }, select: { featuredRank: true } })
        : await transaction.project.findUnique({ where: { id }, select: { featuredRank: true } });
      const changed = kind === "articles"
        ? intent === "delete" ? await transaction.article.deleteMany({ where: deleteWhere }) : await transaction.article.updateMany({ where, data })
        : intent === "delete" ? await transaction.project.deleteMany({ where: deleteWhere }) : await transaction.project.updateMany({ where, data });
      if (changed.count && target?.featuredRank != null) {
        const args = {
          where: { status: { in: ["PUBLISHED" as const, "WITHDRAWN" as const] }, featuredRank: { not: null } },
          orderBy: [{ featuredRank: "asc" as const }, { id: "asc" as const }],
          select: { id: true, featuredRank: true },
        };
        const remaining = kind === "articles" ? await transaction.article.findMany(args) : await transaction.project.findMany(args);
        for (const item of getFeaturedRankCompaction(remaining)) {
          const args = { where: { id: item.id }, data: { featuredRank: item.featuredRank } };
          if (kind === "articles") await transaction.article.updateMany(args);
          else await transaction.project.updateMany(args);
        }
      }
      return changed;
    }, { isolationLevel: "Serializable" });
    if (!result.count) return false;
    if (kind === "articles") invalidateArticles();
    else invalidateProjects();
    if (intent === "delete") updateTag(VISITOR_RECORDS_CACHE_TAG);
    return true;
  } catch {
    return false;
  }
}
