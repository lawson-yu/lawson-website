import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { requireSiteOwner } from "@/server/auth";
import { getAdminProjects } from "@/server/projects";
import { updateFeaturedProject } from "@/server/actions/projects";
import { parseContentFilters } from "@/lib/admin-content-filters";
import { MAX_FEATURED_PROJECTS } from "@/lib/featured-rank";
import { ContentTable } from "@/components/admin/content-table";
import { ContentTableError } from "@/components/admin/content-table-error";
import { ContentTableSkeleton } from "@/components/admin/content-table-skeleton";

export default function AdminProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ContentTableSkeleton />}>
      <AdminProjectsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminProjectsContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireSiteOwner();
  const filters = parseContentFilters(await searchParams);
  const result = await getAdminProjects(filters).catch(() => null);
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  if (!result) return <div className="admin-projects-page"><section><div className="admin-head"><h1>{t("projectsTitle")}</h1></div><ContentTableError /></section></div>;
  const projects = result.rows;

  return (
    <div className="admin-projects-page">
      <section aria-labelledby="admin-projects-heading">
        <div className="admin-head">
          <h1 id="admin-projects-heading">{t("projectsTitle")}</h1>
          <div className="admin-actions">
            <Link
              className={buttonVariants({ variant: "outline", size: "lg", className: "admin-button" })}
              href="/zh/projects"
              target="_blank"
              rel="noreferrer"
            >
              {t("viewPublicProjects")} <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>
        <p className="admin-note">{t("projectsDescription")}</p>

        <ContentTable
          kind="projects"
          limit={MAX_FEATURED_PROJECTS}
          featuredAction={updateFeaturedProject}
          filters={{ ...filters, page: result.page }} total={result.total} pages={result.pages} pageSize={result.pageSize} allCount={result.allCount} createLabel={t("newProject")}
          ranked={result.ranked.map((project) => ({ id: project.id, title: project.name || t("unnamedProject"), slug: project.slug, status: project.status, updatedAt: project.updatedAt.toISOString(), featuredRank: project.featuredRank }))}
          rows={projects.map((project) => ({
            id: project.id,
            title: project.name || t("unnamedProject"),
            slug: project.slug,
            status: project.status,
            updatedAt: project.updatedAt.toISOString(),
            featuredRank: project.featuredRank,
          }))}
        />
      </section>
    </div>
  );
}
