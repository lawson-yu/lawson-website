import type { Metadata } from "next";
import {
  DEFAULT_OG_IMAGE_PATH,
  resolveAbsoluteMediaUrl,
} from "@/lib/media-url";
import { getContentLocale } from "@/lib/content-language";

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

export function getSiteOrigin(override?: string): string {
  const raw = (
    override ||
    process.env.SITE_URL ||
    process.env.BETTER_AUTH_URL ||
    "http://localhost:3000"
  ).trim();
  try {
    return new URL(raw).origin;
  } catch {
    return "http://localhost:3000";
  }
}

function toOgLocale(language: "zh" | "en") {
  return language === "en" ? "en_US" : "zh_CN";
}

function defaultOgImageUrl(siteOrigin: string) {
  return new URL(DEFAULT_OG_IMAGE_PATH, siteOrigin).toString();
}

function toUiLocale(locale: string): "zh" | "en" {
  return locale === "en" ? "en" : "zh";
}

function buildPageMetadata(input: {
  siteOrigin: string;
  locale: "zh" | "en";
  title: string;
  description: string;
  canonical: string;
  languages: NonNullable<Metadata["alternates"]>["languages"];
  index?: boolean;
  shareImageUrl?: string;
  openGraph?:
    | { type: "website" }
    | { type: "article"; publishedTime?: Date | null; authors: string[] };
}): Metadata {
  const shareImageUrl = input.shareImageUrl ?? defaultOgImageUrl(input.siteOrigin);
  const openGraphBase = {
    title: input.title,
    description: input.description,
    url: input.canonical,
    locale: toOgLocale(input.locale),
    alternateLocale: [toOgLocale(input.locale === "en" ? "zh" : "en")],
    images: [
      {
        url: shareImageUrl,
        width: OG_IMAGE_WIDTH,
        height: OG_IMAGE_HEIGHT,
        alt: input.title,
      },
    ],
  };

  return {
    metadataBase: new URL(input.siteOrigin),
    title: input.title,
    description: input.description,
    robots: { index: input.index ?? true, follow: true },
    alternates: {
      canonical: input.canonical,
      languages: input.languages,
    },
    openGraph:
      input.openGraph?.type === "article"
        ? {
            ...openGraphBase,
            type: "article",
            ...(input.openGraph.publishedTime
              ? { publishedTime: input.openGraph.publishedTime.toISOString() }
              : {}),
            authors: input.openGraph.authors,
          }
        : {
            ...openGraphBase,
            type: "website",
          },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
      images: [shareImageUrl],
    },
  };
}

export function buildDetailMetadata(input: {
  section: "articles" | "projects";
  slug: string;
  title: string;
  description: string;
  bodyLanguage: string;
  coverImageKey?: string | null;
  publishedTime?: Date | null;
  siteOrigin?: string;
  mediaBaseUrl?: string;
}): Metadata {
  const siteOrigin = getSiteOrigin(input.siteOrigin);
  const bodyLocale = getContentLocale(input.bodyLanguage);
  const canonical = `/${bodyLocale}/${input.section}/${input.slug}`;
  const coverUrl = resolveAbsoluteMediaUrl(input.coverImageKey, {
    siteOrigin,
    mediaBaseUrl: input.mediaBaseUrl,
  });

  return buildPageMetadata({
    siteOrigin,
    locale: bodyLocale,
    title: input.title,
    description: input.description,
    canonical,
    languages: {
      zh: `/zh/${input.section}/${input.slug}`,
      en: `/en/${input.section}/${input.slug}`,
      "x-default": canonical,
    },
    shareImageUrl: coverUrl ?? undefined,
    openGraph: {
      type: "article",
      publishedTime: input.publishedTime,
      authors: ["Lawson"],
    },
  });
}

export function buildListMetadata(input: {
  locale: string;
  section: "articles" | "projects";
  title: string;
  description: string;
  hasFilterOrLoadState?: boolean;
  siteOrigin?: string;
}): Metadata {
  const siteOrigin = getSiteOrigin(input.siteOrigin);
  const uiLocale = toUiLocale(input.locale);

  return buildPageMetadata({
    siteOrigin,
    locale: uiLocale,
    title: input.title,
    description: input.description,
    canonical: `/${uiLocale}/${input.section}`,
    languages: {
      zh: `/zh/${input.section}`,
      en: `/en/${input.section}`,
      "x-default": `/zh/${input.section}`,
    },
    index: !input.hasFilterOrLoadState,
  });
}

export function buildHomeMetadata(input: {
  locale: string;
  title: string;
  description: string;
  siteOrigin?: string;
}): Metadata {
  const siteOrigin = getSiteOrigin(input.siteOrigin);
  const uiLocale = toUiLocale(input.locale);

  return buildPageMetadata({
    siteOrigin,
    locale: uiLocale,
    title: input.title,
    description: input.description,
    canonical: `/${uiLocale}`,
    languages: {
      zh: "/zh",
      en: "/en",
      "x-default": "/zh",
    },
  });
}
