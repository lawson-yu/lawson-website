import { isValidSlug } from "@/lib/content-domain";

export function isValidExternalProjectUrl(value: string | null) {
  if (!value || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function resolveProjectCardTarget(project: {
  cardTarget: string;
  url: string | null;
  slug: string | null;
  status: string;
  firstPublishedAt: Date | null;
  body: string | null;
  contentLanguage: string | null;
}) {
  if (project.status !== "PUBLISHED" || !project.firstPublishedAt) return { kind: "UNAVAILABLE" as const };
  if (project.cardTarget === "EXTERNAL" && isValidExternalProjectUrl(project.url)) {
    return { kind: "EXTERNAL" as const, href: project.url! };
  }
  if (
    project.cardTarget === "INTERNAL" &&
    project.slug &&
    isValidSlug(project.slug) &&
    project.body &&
    (project.contentLanguage === "zh" || project.contentLanguage === "en")
  ) {
    return { kind: "INTERNAL" as const, href: `/projects/${project.slug}` };
  }
  return { kind: "UNAVAILABLE" as const };
}

export function publishedProjectDetailWhere() {
  return {
    status: "PUBLISHED" as const,
    slug: { not: "" },
    firstPublishedAt: { not: null },
    cardTarget: "INTERNAL" as const,
    body: { not: "" },
    contentLanguage: { in: ["zh", "en"] },
  };
}
