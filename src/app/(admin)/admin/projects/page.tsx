import { getAdminProjects } from "@/server/projects";
import { updateFeaturedProject } from "@/server/content-actions";
import { MAX_FEATURED_PROJECTS } from "@/lib/featured-rank";
import { AdminContentListPage } from "../_components/admin-content-list-page";

export default function AdminProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <AdminContentListPage
      searchParams={searchParams}
      kind="projects"
      className="admin-projects-page"
      headingId="admin-projects-heading"
      titleKey="projectsTitle"
      unnamedTitleKey="unnamedProject"
      createLabelKey="newProject"
      descriptionKey="projectsDescription"
      publicLink={{ href: "/zh/projects", labelKey: "viewPublicProjects" }}
      limit={MAX_FEATURED_PROJECTS}
      loadPage={getAdminProjects}
      featuredAction={updateFeaturedProject}
      mapRow={(project, unnamedTitle) => ({
        id: project.id,
        title: project.name || unnamedTitle,
        slug: project.slug,
        status: project.status,
        updatedAt: project.updatedAt.toISOString(),
        featuredRank: project.featuredRank,
      })}
    />
  );
}
