import "server-only";

import { cacheTag } from "next/cache";
import { getPrisma } from "./db";
import type { ContentFilters } from "@/lib/admin-content-filters";

export async function getPublishedProjects() {
  "use cache";

  cacheTag("projects");
  return getPrisma().project.findMany({
    where: { status: "PUBLISHED" },
    orderBy: [{ firstPublishedAt: "desc" }, { id: "asc" }],
  });
}

export async function getPublishedProjectSitemapEntries() {
  "use cache";
  cacheTag("projects");

  return getPrisma().project.findMany({
    where: {
      status: "PUBLISHED",
      cardTarget: "INTERNAL",
    },
    select: { slug: true, contentLanguage: true, updatedAt: true },
    orderBy: [{ firstPublishedAt: "desc" }],
  });
}

export async function getFeaturedProjects() {
  "use cache";

  cacheTag("projects");
  return getPrisma().project.findMany({
    where: {
      status: "PUBLISHED",
      firstPublishedAt: { not: null },
      featuredRank: { not: null },
    },
    orderBy: [{ featuredRank: "asc" }, { id: "asc" }],
    take: 3,
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      type: true,
      cardTarget: true,
      url: true,
      coverImage: true,
      firstPublishedAt: true,
      createdAt: true,
    },
  });
}

export async function getPublishedProject(slug: string) {
  "use cache";

  cacheTag("projects");
  return getPrisma().project.findFirst({
    where: {
      slug,
      status: "PUBLISHED",
      cardTarget: "INTERNAL",
    },
  });
}

export async function isPublishedProjectSlug(slug: string) {
  const project = await getPrisma().project.findFirst({
    where: {
      slug,
      status: "PUBLISHED",
      cardTarget: "INTERNAL",
      body: { not: "" },
      contentLanguage: { not: "" },
    },
    select: { id: true },
  });

  return Boolean(project);
}

export async function getAdminProjects(filters: ContentFilters) {
  "use cache";
  cacheTag("projects");
  const model = getPrisma().project;
  const where = {
    ...(filters.selection !== "FEATURED" && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(filters.selection === "FEATURED" ? { featuredRank: { not: null } } : filters.selection === "UNFEATURED" ? { featuredRank: null } : {}),
  };
  const [total, allCount, ranked] = await Promise.all([model.count({ where }), model.count(), model.findMany({ where: { featuredRank: { not: null } }, orderBy: [{ featuredRank: "asc" }, { id: "asc" }] })]);
  const page = Math.min(filters.page, Math.max(1, Math.ceil(total / 10)));
  const rows = filters.selection === "FEATURED" ? ranked : await model.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], skip: (page - 1) * 10, take: 10 });
  return { rows, ranked, total, allCount, page };
}

export async function getAdminProject(id: string) {
  "use cache";

  cacheTag("projects");
  return getPrisma().project.findUnique({ where: { id } });
}
