"use client";

import { ArrowRight, ArrowUpRight, Check } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { usePageScroll } from "@/components/public-site/desktop-smooth-scroll";
import { Link } from "@/i18n/navigation";
import { DEFAULT_CARD_COVER_PATH, resolveMediaUrl } from "@/lib/media-url";
import { createShowcaseMotion } from "./showcase-motion";
import styles from "./project-showcase.module.scss";

export type ProjectShowcaseItem = {
  id: string;
  slug: string;
  name: string;
  description: string;
  target: { kind: "INTERNAL" | "EXTERNAL"; href: string } | { kind: "UNAVAILABLE" };
  coverImage: string | null;
  previewLabel: string;
};

export function ProjectShowcase({
  heading,
  internalLabel,
  externalLabel,
  projects,
}: {
  heading: string;
  internalLabel: string;
  externalLabel: string;
  projects: ProjectShowcaseItem[];
}) {
  const section = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const motion = useRef<ReturnType<typeof createShowcaseMotion> | null>(null);
  const pageScroll = usePageScroll();

  useEffect(() => {
    const root = section.current;
    const track = root?.querySelector<HTMLElement>(`.${styles["project-showcase__track"]}`);
    if (!root || !track) return;

    const controller = createShowcaseMotion(
      root,
      track,
      setActive,
      (top, immediate) => pageScroll.scrollTo(top, { immediate }),
      () => pageScroll.cancel(),
    );
    motion.current = controller;
    return () => {
      controller.dispose();
      motion.current = null;
    };
  }, [pageScroll, projects.length]);

  const selectProject = (index: number) => motion.current?.select(index);

  return (
    <section
      ref={section}
      className={`${styles["project-showcase"]} home-featured-projects`}
      id="featured-projects"
      data-screen="projects"
      data-home-motion="home-projects"
      style={{ "--project-height": `${projects.length * 100 - 25}vh` } as CSSProperties}
      aria-labelledby="featured-projects-title"
    >
      <div className={styles["project-showcase__pin"]}>
        <h2 className={styles["project-showcase__heading"]} id="featured-projects-title">{heading}</h2>
        <div className={styles["project-showcase__body"]}>
          <div className={styles["project-showcase__list"]} aria-label={heading}>
            {projects.map((project, index) => (
              <article className={`${styles["project-showcase__item"]} works-card`} data-active={active === index} key={project.id}>
                <button
                  className={styles["project-showcase__select"]}
                  type="button"
                  onClick={() => selectProject(index)}
                  aria-label={project.previewLabel}
                  aria-current={active === index ? "true" : undefined}
                >
                  <span className={styles["project-showcase__number"]} aria-hidden="true">
                    {index <= active ? <Check size={24} strokeWidth={1.8} /> : index + 1}
                  </span>
                  <span>
                    <span className={`${styles["project-showcase__name"]} works-card__title`}>{project.name}</span>
                    <span className={styles["project-showcase__description"]}>{project.description}</span>
                  </span>
                </button>
                {project.target.kind === "EXTERNAL" ? (
                  <a className={`${styles["project-showcase__open"]} project-showcase__open works-card__link`} href={project.target.href} target="_blank" rel="noopener noreferrer" data-umami-event="project-outbound" data-umami-event-project={project.slug}>
                    {externalLabel}<ArrowUpRight aria-hidden="true" size={17} />
                  </a>
                ) : project.target.kind === "INTERNAL" ? (
                  <Link className={`${styles["project-showcase__open"]} project-showcase__open works-card__link`} href={project.target.href}>
                    {internalLabel}<ArrowRight aria-hidden="true" size={17} />
                  </Link>
                ) : null}
              </article>
            ))}
          </div>
          <div className={styles["project-showcase__visuals"]} aria-hidden="true">
            <div className={styles["project-showcase__track"]}>
              {projects.map((project, index) => (
                <figure className={styles["project-showcase__image"]} key={project.id}>
                  <img
                    src={resolveMediaUrl(project.coverImage) ?? DEFAULT_CARD_COVER_PATH}
                    alt=""
                    loading={index === 0 ? "eager" : "lazy"}
                    onError={(event) => {
                      if (event.currentTarget.dataset.fallback) return;
                      event.currentTarget.dataset.fallback = "1";
                      event.currentTarget.src = DEFAULT_CARD_COVER_PATH;
                    }}
                  />
                  <figcaption>{project.name}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
