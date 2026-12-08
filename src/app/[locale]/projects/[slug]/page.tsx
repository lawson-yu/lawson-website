import { connection } from "next/server";
import type { Metadata } from "next";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { VisitTracker } from "@/components/public-site/visit-tracker";
import { ReadingFrame } from "@/components/public-site/reading-frame";
import "@/components/public-site/public-cloud.scss";
import "@/components/public-site/reading-frame.scss";
import { resolveMediaUrl } from "@/lib/media-url";
import { getContentLocale } from "@/lib/content-language";
import { buildDetailMetadata, getSiteOrigin } from "@/lib/seo";
import { getPublishedProject } from "@/server/projects";

type Props = { params: Promise<{ locale: string; slug: string }> };

export const instant = false;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const project = await getPublishedProject(slug);
  if (!project || !project.body || !project.contentLanguage) {
    return { robots: { index: false, follow: false } };
  }

  return buildDetailMetadata({
    section: "projects",
    slug,
    title: project.name,
    description: project.description,
    bodyLanguage: project.contentLanguage,
    coverImageKey: project.coverImage,
    publishedTime: project.firstPublishedAt ?? project.createdAt,
  });
}

export default async function ProjectDetailPage({ params }: Props) {
  await connection();
  const { locale, slug } = await params;
  const project = await getPublishedProject(slug);
  if (!project || !project.body || !project.contentLanguage) notFound();

  const t = await getTranslations({ locale, namespace: "Projects" });
  const publishedAt = project.firstPublishedAt ?? project.createdAt;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(publishedAt);
  const cover = resolveMediaUrl(project.coverImage);
  const bodyLanguage = getContentLocale(project.contentLanguage);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "CreativeWork",
          name: project.name,
          description: project.description,
          url: `${getSiteOrigin()}/${bodyLanguage}/projects/${slug}`,
          inLanguage: bodyLanguage,
          datePublished: publishedAt.toISOString(),
        }).replace(/</g, "\\u003c") }}
      />
      <VisitTracker kind="project" targetId={project.id} />
      <ReadingFrame
        variant="project"
        lang={bodyLanguage}
        heading={
          <>
            <Link className="content-reading__back" href="/projects">
              <ArrowLeft aria-hidden="true" size={17} />
              {t("backToWorks")}
            </Link>
            <h1>{project.name}</h1>
            <div className="project-detail__meta">
              <span>{project.type}</span>
              <time dateTime={publishedAt.toISOString()}>{date}</time>
            </div>
            {project.url && (
              <a className="project-detail__visit" href={project.url} target="_blank" rel="noopener noreferrer" data-umami-event="project-outbound" data-umami-event-project={project.slug}>
                {t("visitProject")}
                <ArrowUpRight aria-hidden="true" size={17} />
              </a>
            )}
          </>
        }
        cover={cover ? <img src={cover} alt="" /> : undefined}
        lede={project.description}
        markdown={project.body}
        contentsLabel={t("contents")}
        contentsKey={project.slug}
        codeScrollLabel={t("codeScrollLabel")}
        footer={
          <Link href="/projects">
            {t("continueBrowsing")} <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
        }
      />
    </>
  );
}
