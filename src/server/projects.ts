import "server-only";

import { cacheTag, updateTag } from "next/cache";
import { isValidSlug } from "@/lib/slug";
import { getPrisma } from "./db";
import type { ContentFilters } from "@/lib/admin-content-filters";
import { getFeaturedRankUpdates, MAX_FEATURED_PROJECTS, type FeaturedIntent } from "@/lib/featured-rank";
import { ADMIN_CONTENT_PAGE_SIZE } from "@/lib/admin-content-pagination";
import { publishedProjectDetailWhere, resolveProjectCardTarget } from "@/lib/project-card-target";
export { publishedProjectDetailWhere } from "./project-detail-eligibility";

const PROJECTS_CACHE_TAG = "projects";

export function invalidateProjects() {
  updateTag(PROJECTS_CACHE_TAG);
}

export async function updateFeaturedProjectRank(id: string, intent: FeaturedIntent) {
  if (!id) return false;
  return getPrisma().$transaction(async (transaction) => {
    const target = await transaction.project.findUnique({ where: { id }, select: { id: true, status: true, featuredRank: true } });
    if (!target) return false;
    const featured = await transaction.project.findMany({
      where: { status: { in: ["PUBLISHED", "WITHDRAWN"] }, featuredRank: { not: null } },
      orderBy: [{ featuredRank: "asc" }, { id: "asc" }],
      select: { id: true, status: true, featuredRank: true },
    });
    const updates = getFeaturedRankUpdates(featured, target, intent, MAX_FEATURED_PROJECTS);
    if (!updates) return false;
    for (const item of updates.updates) {
      await transaction.project.update({ where: { id: item.id }, data: { featuredRank: item.featuredRank } });
    }
    if (updates.clearId) await transaction.project.update({ where: { id: updates.clearId }, data: { featuredRank: null } });
    return true;
  }, { isolationLevel: "Serializable" });
}

export async function getPublishedProjects() {
  "use cache";

  cacheTag(PROJECTS_CACHE_TAG);
  const projects = await getPrisma().project.findMany({
    where: { status: "PUBLISHED" },
    orderBy: [{ firstPublishedAt: "desc" }, { id: "asc" }],
  });
  return projects.filter((project) => resolveProjectCardTarget(project).kind !== "UNAVAILABLE");
}

export async function getPublishedProjectSitemapEntries() {
  "use cache";
  cacheTag(PROJECTS_CACHE_TAG);

  return getPrisma().project.findMany({
    where: publishedProjectDetailWhere(),
    select: { slug: true, contentLanguage: true, updatedAt: true },
    orderBy: [{ firstPublishedAt: "desc" }],
  }).then((entries) => entries.filter((entry) => isValidSlug(entry.slug)));
}

export async function getFeaturedProjects() {
  "use cache";

  cacheTag(PROJECTS_CACHE_TAG);
  const projects = await getPrisma().project.findMany({
    where: { status: "PUBLISHED", featuredRank: { not: null } },
    orderBy: [{ featuredRank: "asc" }, { id: "asc" }],
  });
  return projects
    .filter((project) => resolveProjectCardTarget(project).kind !== "UNAVAILABLE")
    .slice(0, MAX_FEATURED_PROJECTS);
}

export async function getPublishedProject(slug: string) {
  "use cache";

  cacheTag(PROJECTS_CACHE_TAG);
  if (!isValidSlug(slug)) return null;
  return getPrisma().project.findFirst({
    where: { ...publishedProjectDetailWhere(), slug },
  });
}

export async function isPublishedProjectSlug(slug: string) {
  if (!isValidSlug(slug)) return false;
  const project = await getPrisma().project.findFirst({
    where: { ...publishedProjectDetailWhere(), slug },
    select: { id: true },
  });

  return Boolean(project);
}

export async function getAdminProjects(filters: ContentFilters) {
  "use cache";
  cacheTag(PROJECTS_CACHE_TAG);
  const model = getPrisma().project;
  const where = {
    ...(filters.selection !== "FEATURED" && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(filters.selection === "FEATURED" ? { featuredRank: { not: null } } : filters.selection === "UNFEATURED" ? { featuredRank: null } : {}),
  };
  const [total, allCount, ranked] = await Promise.all([model.count({ where }), model.count(), model.findMany({ where: { featuredRank: { not: null } }, orderBy: [{ featuredRank: "asc" }, { id: "asc" }] })]);
  const pages = Math.max(1, Math.ceil(total / ADMIN_CONTENT_PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  const rows = filters.selection === "FEATURED" ? ranked : await model.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], skip: (page - 1) * ADMIN_CONTENT_PAGE_SIZE, take: ADMIN_CONTENT_PAGE_SIZE });
  return { rows, ranked, total, allCount, page, pages, pageSize: ADMIN_CONTENT_PAGE_SIZE };
}

export async function getAdminProject(id: string) {
  "use cache";

  cacheTag(PROJECTS_CACHE_TAG);
  return getPrisma().project.findUnique({ where: { id } });
}
