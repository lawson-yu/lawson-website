import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight, Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { AdminShell } from "@/components/admin/admin-shell";
import { requireSiteOwner } from "@/server/auth";
import { getAdminProjects } from "@/server/projects";
import { updateFeaturedProject } from "@/server/actions/projects";
import { ContentTable } from "@/components/admin/content-table";

export default function AdminProjectsPage() {
  return (
    <Suspense fallback={<main className="admin-page" aria-busy="true" />}>
      <AdminProjectsContent />
    </Suspense>
  );
}

async function AdminProjectsContent() {
  const session = await requireSiteOwner();
  const projects = await getAdminProjects();
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });

  return (
    <AdminShell activeSection="projects" userEmail={session.user.email} pageClassName="admin-projects-page">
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
            <Link className={buttonVariants({ size: "lg", className: "admin-button admin-button--primary" })} href="/admin/projects/new">
              <Plus size={17} aria-hidden="true" /> {t("newProject")}
            </Link>
          </div>
        </div>
        <p className="admin-note">{t("projectsDescription")}</p>

        <ContentTable
          kind="projects"
          limit={3}
          featuredAction={updateFeaturedProject}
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
    </AdminShell>
  );
}
