import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { AdminShell } from "@/components/admin/admin-shell";
import { requireSiteOwner } from "@/server/auth";
import { getAdminProject } from "@/server/projects";
import { ProjectEditor } from "./project-editor";

export function ProjectEditorPage({ projectId }: { projectId?: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<main className="admin-page" aria-busy="true" />}>
      <ProjectEditorContent projectId={projectId} />
    </Suspense>
  );
}

async function ProjectEditorContent({ projectId }: { projectId?: Promise<{ id: string }> }) {
  const session = await requireSiteOwner();
  const project = projectId ? await getAdminProject((await projectId).id) : undefined;
  if (projectId && !project) notFound();
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  const statusLabel = project?.status === "PUBLISHED" ? t("published") : project?.status === "WITHDRAWN" ? t("withdrawn") : t("draft");

  return (
    <AdminShell activeSection="projects" userEmail={session.user.email} pageClassName="admin-projects-page">
      <Link className="admin-back" href="/admin/projects">
        <ArrowLeft size={16} aria-hidden="true" /> {t("backToProjects")}
      </Link>
      <div className="admin-head">
        <h1>{project ? project.name || t("unnamedProject") : t("newProject")}</h1>
        <span className="admin-status" data-status={statusLabel}>{statusLabel}</span>
        {project?.featuredRank != null && (
          <span className="admin-status">
            {t("featuredPosition", { rank: project.featuredRank })}
            {project.status === "WITHDRAWN" && ` · ${t("featuredHidden")}`}
          </span>
        )}
      </div>
      <ProjectEditor project={project ? { ...project, firstPublishedAt: project.firstPublishedAt?.toISOString() ?? null } : undefined} />
    </AdminShell>
  );
}
