import { connection } from "next/server";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { buildListMetadata } from "@/lib/seo";
import { getPublishedProjects } from "@/server/projects";
import { ProjectCard } from "./_components/project-card";
import { WorksBrowseLink } from "./_components/works-browse-link";
import { PublicCloud } from "@/components/public-site/public-cloud";
import "@/components/public-site/public-cloud.scss";
import { Suspense } from "react";
import { ProjectsSkeleton } from "./_components/projects-skeleton";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Projects" });
  return buildListMetadata({
    locale,
    section: "projects",
    title: `${t("title")} | LAWSON`,
    description: t("description"),
    hasFilterOrLoadState: false,
  });
}

export default function ProjectsPage({ params }: Props) {
  return (
    <Suspense fallback={<ProjectsSkeleton />}>
      <ProjectsPageContent params={params} />
    </Suspense>
  );
}

async function ProjectsPageContent({ params }: Props) {
  await connection();
  const { locale } = await params;
  const t = await getTranslations("Projects");
  const projects = await getPublishedProjects();

  return (
    <main className="works-page">
      <header className="works-intro">
        <div className="works-intro__art">
          <PublicCloud variant="B" />
        </div>
        <div className="works-intro__frame">
          <div className="works-intro__wordmark" aria-hidden="true"><span>WORKS</span></div>
          <div className="works-intro__content">
            <h1>{t("title")}</h1>
            <p>{t("description")}</p>
          </div>
          <WorksBrowseLink label={t("browseAll")} />
        </div>
      </header>
      {projects.length ? (
        <section className="works-grid" id="works-grid" aria-label={t("title")}>
          {projects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              locale={locale}
              labels={{ internal: t("internalTarget"), external: t("externalTarget") }}
            />
          ))}
        </section>
      ) : (
        <section className="works-empty" id="works-grid" aria-live="polite">
          <h2>{t("emptyTitle")}</h2>
          <p>{t("emptyDescription")}</p>
        </section>
      )}
    </main>
  );
}
