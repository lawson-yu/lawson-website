import { ArrowDown, ArrowRight, ArrowUpRight } from "lucide-react";
import { ContentCover } from "@/components/public-site/content-cover";
import { Link } from "@/i18n/navigation";
import { resolveMediaUrl } from "@/lib/media-url";
import { resolveProjectCardTarget } from "@/lib/project-card-target";

type ProjectCardData = {
  slug: string;
  name: string;
  description: string;
  type: string;
  cardTarget: "INTERNAL" | "EXTERNAL";
  url: string | null;
  coverImage: string | null;
  firstPublishedAt: Date | null;
  createdAt: Date;
  contentLanguage: string | null;
  body: string | null;
  status: string;
};

export function ProjectCard({
  project,
  locale,
  labels,
}: {
  project: ProjectCardData;
  locale: string;
  labels: { internal: string; external: string };
}) {
  const publishedAt = project.firstPublishedAt ?? project.createdAt;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(publishedAt);
  const target = resolveProjectCardTarget(project);
  const isExternal = target.kind === "EXTERNAL";
  const destination = target.kind === "EXTERNAL" ? labels.external : labels.internal;
  const card = (
    <>
      <span className="works-card__cover" aria-hidden="true">
        <ContentCover
          coverSrc={resolveMediaUrl(project.coverImage)}
          title={project.name}
          category={project.type}
          year={publishedAt.getUTCFullYear()}
          variant="project"
          emphasis="card"
        />
      </span>
      <span className="works-card__info">
        <span className="works-card__meta">
          <span>{project.type}</span>
          <time dateTime={publishedAt.toISOString()}>{date}</time>
        </span>
        <span className="works-card__title">{project.name}</span>
        <span className="works-card__description">{project.description}</span>
        <span className="works-card__destination">
          {destination}
          {isExternal ? (
            <ArrowUpRight aria-hidden="true" size={17} />
          ) : (
            <ArrowRight aria-hidden="true" size={17} />
          )}
        </span>
      </span>
    </>
  );

  return (
    <article className="works-card">
      {target.kind === "EXTERNAL" ? (
        <a className="works-card__link" href={target.href} target="_blank" rel="noopener noreferrer" data-umami-event="project-outbound" data-umami-event-project={project.slug}>{card}<span className="works-visually-hidden">{labels.external}</span></a>
      ) : target.kind === "INTERNAL" ? (
        <Link className="works-card__link" href={target.href}>{card}</Link>
      ) : (
        <div className="works-card__link" aria-disabled="true">{card}</div>
      )}
    </article>
  );
}

export function WorksBrowseLink({ label }: { label: string }) {
  return (
    <a className="works-browse" href="#works-grid">
      {label}
      <ArrowDown aria-hidden="true" size={17} />
    </a>
  );
}
