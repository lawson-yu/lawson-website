import { connection } from "next/server";
import type { Metadata } from "next";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ArticleDetailListLink } from "../_components/article-list-return";
import { VisitTracker } from "@/components/public-site/visit-tracker";
import { ReadingContents, ReadingFrame } from "@/components/public-site/reading-frame";
import "@/components/public-site/public-cloud.scss";
import "@/components/public-site/reading-frame.scss";
import { resolveMediaUrl } from "@/lib/media-url";
import { getContentLocale } from "@/lib/content-language";
import { buildDetailMetadata } from "@/lib/seo";
import { getPublishedArticle } from "@/server/articles";
import { ArticleMarkdown } from "./_components/article-markdown";
import { getMarkdownHeadings } from "@/components/public-site/markdown-headings";

type ArticlePageProps = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ returnTo?: string }>;
};

export const instant = false;

type PublishedArticle = NonNullable<Awaited<ReturnType<typeof getPublishedArticle>>> & {
  firstPublishedAt: Date;
  bodyLanguage: string;
};

async function readArticle(slug: string): Promise<PublishedArticle | null> {
  const article = await getPublishedArticle(slug);
  const firstPublishedAt = article?.firstPublishedAt;
  const bodyLanguage = article?.bodyLanguage;
  if (!article || !firstPublishedAt || !bodyLanguage) return null;
  return { ...article, firstPublishedAt, bodyLanguage };
}

export async function generateMetadata({ params }: ArticlePageProps): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const article = await readArticle(slug);
  if (!article) return { robots: { index: false, follow: false } };

  return buildDetailMetadata({
    section: "articles",
    slug,
    title: article.title,
    description: article.excerpt,
    bodyLanguage: article.bodyLanguage,
    coverImageKey: article.coverImageKey,
    publishedTime: article.firstPublishedAt,
  });
}

function articleReturnHref(returnTo: string | undefined) {
  if (!returnTo) return "/articles";

  try {
    const destination = new URL(returnTo, "https://lawson.invalid");
    if (destination.origin !== "https://lawson.invalid" || destination.pathname !== "/articles") {
      return "/articles";
    }

    const query = new URLSearchParams();
    for (const key of ["q", "tag", "limit"]) {
      const value = destination.searchParams.get(key);
      if (value) query.set(key, value);
    }
    const search = query.toString();
    return search ? `/articles?${search}` : "/articles";
  } catch {
    return "/articles";
  }
}

function formatDate(date: Date, locale: string) {
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export default async function ArticlePage({ params, searchParams }: ArticlePageProps) {
  await connection();
  const [{ locale, slug }, { returnTo }] = await Promise.all([params, searchParams]);
  const returnHref = articleReturnHref(returnTo);
  const [t, article] = await Promise.all([
    getTranslations({ locale, namespace: "Articles" }),
    readArticle(slug),
  ]);
  if (!article) notFound();

  const headings = getMarkdownHeadings(article.body);
  const h2Count = headings.filter(({ depth }) => depth === 2).length;
  const showContents = h2Count >= 2;
  const bodyLanguage = getContentLocale(article.bodyLanguage);
  const coverUrl = resolveMediaUrl(article.coverImageKey);

  return (
    <>
      <VisitTracker kind="article" targetId={article.id} />
      <ReadingFrame
        lang={bodyLanguage}
        bodyClassName="article-reading__body"
        heading={
          <>
            <ArticleDetailListLink className="content-reading__back" href={returnHref} restore={Boolean(returnTo)}>
              <ArrowLeft aria-hidden="true" size={17} />
              {t("back")}
            </ArticleDetailListLink>
            <h1 tabIndex={-1}>{article.title}</h1>
            <p className="article-reading__byline">
              <span>{t("author")}</span>
              <time dateTime={article.firstPublishedAt.toISOString()}>
                {formatDate(article.firstPublishedAt, locale)}
              </time>
            </p>
            {article.tags.length > 0 && (
              <div className="article-reading__tags" aria-label={t("tags")}>
                {article.tags.map((tag) => (
                  <ArticleDetailListLink href={`/articles?tag=${encodeURIComponent(tag.id)}`} key={tag.id}>
                    {tag.name}
                  </ArticleDetailListLink>
                ))}
              </div>
            )}
          </>
        }
        cover={
          coverUrl ? (
                    <img src={coverUrl} alt="" />
          ) : undefined
        }
        contents={showContents ? <ReadingContents headings={headings} label={t("contents")} detailsKey={article.slug ?? slug} /> : undefined}
      >
        <p className="content-reading__lede">{article.excerpt}</p>
        <div className="typeset typeset-docs max-w-[42em]">
          <ArticleMarkdown markdown={article.body} headings={headings} />
        </div>
        <footer className="content-reading__end">
          <ArticleDetailListLink href={returnHref} restore={Boolean(returnTo)}>
            {t("continue")}
            <ArrowUpRight aria-hidden="true" size={17} />
          </ArticleDetailListLink>
        </footer>
      </ReadingFrame>
    </>
  );
}
