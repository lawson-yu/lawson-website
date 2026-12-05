import { isValidSlug } from "@/lib/slug";

export function isValidPublishedArticleSlug(slug: string | null | undefined): slug is string {
  return Boolean(slug && slug.length <= 120 && isValidSlug(slug));
}

export function publishedArticleDetailWhere() {
  return {
    status: "PUBLISHED" as const,
    slug: { not: "" },
    firstPublishedAt: { not: null },
    bodyLanguage: { in: ["zh", "en"] },
  };
}
