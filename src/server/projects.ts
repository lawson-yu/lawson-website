import "server-only";

import { cacheTag } from "next/cache";
import { isContentLanguage, isValidSlug } from "@/lib/content-domain";
import { getPrisma } from "./db";
import type { ContentFilters } from "@/lib/admin-content";
import { MAX_FEATURED_PROJECTS } from "@/lib/featured-rank";
import { publishedProjectDetailWhere, resolveProjectCardTarget } from "@/lib/project-card-target";
import { PROJECTS_CACHE_TAG, queryAdminContentPage } from "./content-lifecycle";

export { publishedProjectDetailWhere } from "@/lib/project-card-target";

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
  const project = await getPrisma().project.findFirst({
    where: { ...publishedProjectDetailWhere(), slug },
  });
  // 运行时收窄：publishedProjectDetailWhere 已约束这些字段非空，在此兜底以向调用方提供强类型
  if (
    !project ||
    !project.slug ||
    !project.firstPublishedAt ||
    !project.body ||
    !isContentLanguage(project.contentLanguage)
  ) {
    return null;
  }

  return {
    ...project,
    slug: project.slug,
    firstPublishedAt: project.firstPublishedAt,
    body: project.body,
    contentLanguage: project.contentLanguage,
  };
}

export async function isPublishedProjectSlug(slug: string) {
  if (!isValidSlug(slug)) return false;
  const project = await getPrisma().project.findFirst({
    where: { ...publishedProjectDetailWhere(), slug },
    select: { id: true },
  });

  return Boolean(project);
}

// 保留独立 `"use cache"` + `cacheTag` 边界，使作品后台列表按域标签缓存失效（ADR-0004）。
export async function getAdminProjects(filters: ContentFilters) {
  "use cache";
  cacheTag(PROJECTS_CACHE_TAG);
  return queryAdminContentPage("projects", filters);
}

export async function getAdminProject(id: string) {
  "use cache";

  cacheTag(PROJECTS_CACHE_TAG);
  return getPrisma().project.findUnique({ where: { id } });
}
