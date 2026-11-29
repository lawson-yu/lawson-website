"use client";

import { ChevronDown } from "lucide-react";
import { useLenis } from "lenis/react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { ReadingHeading } from "./reading-frame";

function ReadingContentsList({
  headings,
  label,
  activeId,
  onLinkClick,
  showLabel = true,
}: {
  headings: ReadingHeading[];
  label: string;
  activeId?: string;
  onLinkClick: (event: MouseEvent<HTMLAnchorElement>, id: string) => void;
  showLabel?: boolean;
}) {
  const sections: Array<{ heading: ReadingHeading; children: ReadingHeading[] }> = [];
  for (const heading of headings) {
    if (heading.depth === 2) sections.push({ heading, children: [] });
    else sections.at(-1)?.children.push(heading);
  }

  return (
    <nav aria-label={label}>
      {showLabel && <p>{label}</p>}
      <ul>
        {sections.map(({ heading, children }) => (
          <li key={heading.id}>
            <a
              href={`#${encodeURIComponent(heading.id)}`}
              aria-current={activeId === heading.id ? "location" : undefined}
              onClick={(event) => onLinkClick(event, heading.id)}
            >
              {heading.text}
            </a>
            {children.length > 0 && (
              <ul>
                {children.map((child) => (
                  <li key={child.id}>
                    <a
                      href={`#${encodeURIComponent(child.id)}`}
                      aria-current={activeId === child.id ? "location" : undefined}
                      onClick={(event) => onLinkClick(event, child.id)}
                    >
                      {child.text}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function ReadingContents({
  headings,
  label,
  detailsKey,
}: {
  headings: ReadingHeading[];
  label: string;
  detailsKey: string;
}) {
  return <ReadingContentsContent key={detailsKey} headings={headings} label={label} />;
}

function ReadingContentsContent({
  headings,
  label,
}: {
  headings: ReadingHeading[];
  label: string;
}) {
  const lenis = useLenis();
  const [activeId, setActiveId] = useState(headings[0]?.id);
  const activeLocked = useRef(false);

  useEffect(() => {
    const body = document.querySelector<HTMLElement>(".content-reading__body");
    if (!body) return;

    activeLocked.current = false;
    let frame = 0;
    const updateActive = () => {
      if (activeLocked.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const activationLine = Math.min(240, window.innerHeight * 0.3);
        let currentId = headings[0]?.id;
        const content = body.closest<HTMLElement>(".public-content");
        if (content && content.getBoundingClientRect().bottom <= window.innerHeight) {
          const lastId = headings.at(-1)?.id;
          if (lastId) currentId = lastId;
        } else {
          for (const { id } of headings) {
            const target = document.getElementById(id);
            if (target && body.contains(target) && target.getBoundingClientRect().top <= activationLine) {
              currentId = id;
            }
          }
        }
        if (currentId) setActiveId(currentId);
      });
    };
    const resumeTracking = () => {
      activeLocked.current = false;
      updateActive();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) {
        resumeTracking();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(".content-reading__contents, .content-reading__contents-mobile")) {
        resumeTracking();
      }
    };

    body.querySelectorAll<HTMLElement>("[data-reading-current]").forEach((heading) => {
      heading.removeAttribute("data-reading-current");
    });
    if (headings[0]) document.getElementById(headings[0].id)?.setAttribute("data-reading-current", "");
    updateActive();
    window.addEventListener("scroll", updateActive, { passive: true });
    window.addEventListener("resize", updateActive);
    window.addEventListener("wheel", resumeTracking, { passive: true });
    window.addEventListener("touchstart", resumeTracking, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updateActive);
      window.removeEventListener("resize", updateActive);
      window.removeEventListener("wheel", resumeTracking);
      window.removeEventListener("touchstart", resumeTracking);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [headings]);

  useEffect(() => {
    const body = document.querySelector<HTMLElement>(".content-reading__body");
    body?.querySelectorAll<HTMLElement>("[data-reading-current]").forEach((heading) => {
      heading.removeAttribute("data-reading-current");
    });
    if (activeId) document.getElementById(activeId)?.setAttribute("data-reading-current", "");
  }, [activeId]);

  const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const target = document.getElementById(id);
    if (!target || !target.closest(".content-reading__body")) return;
    event.preventDefault();

    const rect = target.getBoundingClientRect();
    const currentScroll = window.scrollY;
    const bottomInset = Math.min(80, window.innerHeight * 0.12);
    let nextScroll = currentScroll;
    if (rect.top < 112) nextScroll += rect.top - 112;
    else if (rect.bottom > window.innerHeight - bottomInset) {
      nextScroll += rect.bottom - (window.innerHeight - bottomInset);
    }

    nextScroll = Math.max(0, nextScroll);
    const footer = document.querySelector(".public-footer");
    const content = target.closest<HTMLElement>(".public-content");
    if (nextScroll > currentScroll && content && footer && getComputedStyle(footer).position === "sticky") {
      const contentBottom = content.getBoundingClientRect().bottom + currentScroll;
      const revealRadius = Number.parseFloat(getComputedStyle(content).getPropertyValue("--footer-reveal-radius")) || 0;
      const safeScroll = contentBottom - window.innerHeight - revealRadius - 1;
      nextScroll = Math.min(nextScroll, Math.max(currentScroll, safeScroll));
    }

    if (nextScroll !== currentScroll) {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (lenis) lenis.scrollTo(nextScroll);
      else window.scrollTo({ top: Math.max(0, nextScroll), behavior: reducedMotion ? "instant" : "smooth" });
    }

    if (event.detail === 0) target.focus({ preventScroll: true });
    activeLocked.current = true;
    setActiveId(id);
    if (window.location.hash !== event.currentTarget.hash) {
      window.history.pushState(null, "", event.currentTarget.href);
    }
  };

  return (
    <>
      <aside className="content-reading__contents">
        <ReadingContentsList headings={headings} label={label} activeId={activeId} onLinkClick={handleLinkClick} />
      </aside>
      <details className="content-reading__contents-mobile">
        <summary>
          {label}
          <ChevronDown aria-hidden="true" size={16} />
        </summary>
        <ReadingContentsList
          headings={headings}
          label={label}
          activeId={activeId}
          onLinkClick={handleLinkClick}
          showLabel={false}
        />
      </details>
    </>
  );
}
