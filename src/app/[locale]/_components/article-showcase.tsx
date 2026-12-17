"use client";

import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";
import { mobileArticleHandoff, seg, smooth } from "@/components/home-character/home-stage/scroll";
import { measureHomeTransitionCoordinates } from "@/components/home-character/home-stage/coordinates";
import { usePageScroll } from "@/components/public-site/desktop-smooth-scroll";
import { Link } from "@/i18n/navigation";
import { articleScroll } from "./showcase-motion";
import "./article-showcase.scss";

const WHEEL_IDLE_MS = 300;
const SNAP_DURATION = 0.42;
const ARTICLE_SNAP_SOURCE = "article-showcase:snap";

function settleEasing(progress: number) {
  const decay = 7;
  return (1 - (1 + decay * progress) * Math.exp(-decay * progress)) /
    (1 - (1 + decay) * Math.exp(-decay));
}

type ArticleShowcaseItem = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
};

export function ArticleShowcase({
  title,
  articles,
}: {
  title: string;
  articles: ArticleShowcaseItem[];
}) {
  const section = useRef<HTMLElement>(null);
  const pageScroll = usePageScroll();

  useEffect(() => {
    const links = [...(section.current?.querySelectorAll<HTMLElement>(".article-showcase__link") ?? [])];
    let frame = 0;
    let active = true;
    const alignArrows = () => {
      frame = 0;
      for (const link of links) {
        const text = link.querySelector("span");
        const arrow = link.querySelector("svg");
        if (!text || !arrow || !link.offsetWidth) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        const firstLine = range.getClientRects()[0];
        const scale = link.getBoundingClientRect().width / link.offsetWidth;
        if (!firstLine || !scale) continue;
        const gap = (arrow.getBoundingClientRect().left - firstLine.right) / scale;
        const previous = Number.parseFloat(link.style.getPropertyValue("--arrow-shift")) || 0;
        link.style.setProperty("--arrow-shift", `${Math.min(0, previous + 5 - gap)}px`);
      }
    };
    const schedule = () => {
      if (active && !frame) frame = requestAnimationFrame(alignArrows);
    };
    const observer = new ResizeObserver(schedule);
    links.forEach((link) => observer.observe(link));
    document.fonts.ready.then(schedule);
    schedule();
    return () => {
      active = false;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [articles]);

  const selectArticle = (index: number) => {
    const root = section.current;
    if (!root || articles.length < 2) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root.querySelectorAll<HTMLAnchorElement>(".article-showcase__link")[index]?.scrollIntoView({ block: "center" });
      return;
    }
    const mobile = matchMedia("(max-width: 767px)").matches;
    if (mobile && !root.hasAttribute("data-mobile-motion")) return;
    const height = (mobile && root.querySelector(".article-showcase__list")?.clientHeight) || window.innerHeight;
    const top = root.getBoundingClientRect().top + window.scrollY + (0.8 + index * 0.5) * height;
    if (mobile) {
      window.scrollTo({ top, behavior: "smooth" });
      return;
    }
    pageScroll.scrollTo(top);
  };

  useEffect(() => {
    const root = section.current;
    const list = root?.querySelector<HTMLElement>(".article-showcase__list");
    if (!root || !list) return;

    const items = [...root.querySelectorAll<HTMLElement>(".article-showcase__item")];
    const links = items.map((item) => item.querySelector("a"));
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const mobile = matchMedia("(max-width: 767px)");
    const transition = root.nextElementSibling?.matches(".particle-transition") ? root.nextElementSibling : null;
    let frame = 0;
    let pointerDown = false;
    let pendingSettle = false;
    let lastWheel = -Infinity;
    let wheelDirection = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastReveal = NaN;
    let lastProgress = NaN;
    let lastCurrent = -1;
    let mobileHeight = 0;
    let articleTop = 0;
    let transitionTop = 0;
    let measureFrame = 0;

    const update = () => {
      frame = 0;
      if (motion.matches || items.length < 2 || (mobile.matches && !root.hasAttribute("data-mobile-motion"))) {
        pendingSettle = false;
        list.style.removeProperty("opacity");
        list.style.removeProperty("transform");
        list.inert = false;
        root.style.removeProperty("--article-veil");
        root.style.removeProperty("--mobile-article-visibility");
        lastReveal = NaN;
        lastProgress = NaN;
        lastCurrent = -1;
        return;
      }

      const offset = mobile.matches ? window.scrollY - articleTop : -root.getBoundingClientRect().top;
      const vh = mobile.matches ? mobileHeight : window.innerHeight;
      const { progress, reveal } = articleScroll(offset, vh, items.length);

      if (mobile.matches) {
        const { articleExit } = mobileArticleHandoff(window.scrollY, transitionTop, vh);
        const visibility = smooth(seg(offset, .24 * vh, .65 * vh)) * (1 - articleExit);
        if (visibility !== lastReveal) {
          list.style.opacity = String(visibility);
          root.style.setProperty("--mobile-article-visibility", String(visibility));
          list.inert = visibility < 0.08;
          lastReveal = visibility;
        }
      } else {
        root.style.removeProperty("--mobile-article-visibility");
        if (reveal !== lastReveal) {
          list.style.opacity = String(reveal);
          list.inert = reveal < 0.05;
          root.style.setProperty("--article-veil", String(reveal));
          lastReveal = reveal;
        }
      }

      if (progress === lastProgress) return;

      list.style.removeProperty("transform");
      const current = Math.round(progress);
      const curveFreq = mobile.matches ? 1.15 : 1.2;
      items.forEach((item, index) => {
        const distance = index - progress;
        item.style.setProperty("--distance", String(distance));
        item.style.setProperty("--curve", String(Math.sin(distance * curveFreq)));
        item.style.setProperty("--strength", String(Math.max(0, 1 - Math.abs(distance))));
        if (current === lastCurrent) return;
        item.dataset.current = String(index === current);
        if (index === current) links[index]?.setAttribute("aria-current", "true");
        else links[index]?.removeAttribute("aria-current");
      });

      lastProgress = progress;
      lastCurrent = current;
    };

    const settle = () => {
      const scrollState = pageScroll.getState();
      if (!pendingSettle || pointerDown || motion.matches || mobile.matches || scrollState.isLocked || scrollState.isStopped) return;
      const smoothing = scrollState.isSmoothScrolling;
      if (smoothing && (!wheelDirection || scrollState.hasProgrammaticSource)) return;
      clearTimeout(timer);
      const remaining = lastWheel + WHEEL_IDLE_MS - performance.now();
      if (remaining > 0) {
        timer = setTimeout(settle, remaining);
        return;
      }
      pendingSettle = false;

      const offset = -root.getBoundingClientRect().top;
      const inertia = smoothing ? scrollState.targetPosition - scrollState.position : 0;
      const { snap } = articleScroll(offset + inertia, window.innerHeight, items.length);
      if (snap === null || Math.abs(snap - offset) <= 2) return;
      // 小幅滚动可以逐次推进，自动对齐只沿着当前滚动方向补齐距离。
      if (wheelDirection && (snap - offset - inertia) * wheelDirection < -1) return;

      const top = window.scrollY + snap - offset;
      pageScroll.snapTo(top, {
        source: ARTICLE_SNAP_SOURCE,
        duration: SNAP_DURATION,
        easing: settleEasing,
      });
    };
    const scroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
      const scrollState = pageScroll.getState();
      if (motion.matches || mobile.matches || items.length < 2 || scrollState.source === ARTICLE_SNAP_SOURCE) return;
      if (wheelDirection && performance.now() - lastWheel < WHEEL_IDLE_MS) return;
      if (scrollState.isSmoothScrolling) return;
      pendingSettle = true;
      clearTimeout(timer);
      timer = setTimeout(settle, 150);
    };
    const wheel = (event: WheelEvent) => {
      if (motion.matches || mobile.matches || items.length < 2 || event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      lastWheel = performance.now();
      wheelDirection = Math.sign(event.deltaY);
      pendingSettle = true;
      clearTimeout(timer);
      timer = setTimeout(settle, WHEEL_IDLE_MS);
    };
    const resetWheel = () => {
      lastWheel = -Infinity;
      wheelDirection = 0;
      pendingSettle = false;
      clearTimeout(timer);
    };
    const down = () => {
      pointerDown = true;
      resetWheel();
    };
    const up = () => {
      pointerDown = false;
      if (pendingSettle) {
        clearTimeout(timer);
        timer = setTimeout(settle, 150);
      }
    };

    const handleResize = () => {
      const useMobileMotion = mobile.matches && !motion.matches && items.length > 1 &&
        typeof CSS !== "undefined" && CSS.supports("height", "100svh");
      root.toggleAttribute("data-mobile-motion", useMobileMotion);
      let transitionCoordinates = mobile.matches && transition instanceof HTMLElement
        ? measureHomeTransitionCoordinates(transition)
        : null;
      mobileHeight = transitionCoordinates?.pinHeight || list.clientHeight || window.innerHeight;
      let travel = root.offsetHeight - mobileHeight;
      if (useMobileMotion && travel < (0.8 + (items.length - 1) * 0.5) * mobileHeight) {
        root.removeAttribute("data-mobile-motion");
        if (transition instanceof HTMLElement) {
          transitionCoordinates = measureHomeTransitionCoordinates(transition);
        }
      }
      articleTop = root.getBoundingClientRect().top + window.scrollY;
      mobileHeight = transitionCoordinates?.pinHeight || mobileHeight;
      travel = root.offsetHeight - mobileHeight;
      transitionTop = transitionCoordinates?.documentTop ?? articleTop + travel;
      if (mobile.matches) root.style.removeProperty("--article-veil");
      lastReveal = NaN;
      lastProgress = NaN;
      lastCurrent = -1;
      update();
    };
    const scheduleMeasure = () => {
      if (measureFrame) return;
      measureFrame = requestAnimationFrame(() => {
        measureFrame = 0;
        handleResize();
      });
    };
    handleResize();
    const resizeObserver = new ResizeObserver(scheduleMeasure);
    resizeObserver.observe(document.body);
    resizeObserver.observe(root);
    if (transition instanceof HTMLElement) resizeObserver.observe(transition);
    const mutationObserver = new MutationObserver(scheduleMeasure);
    mutationObserver.observe(root.closest<HTMLElement>(".home-site") ?? root, { childList: true, subtree: true });
    motion.addEventListener("change", handleResize);
    mobile.addEventListener("change", handleResize);
    window.addEventListener("keydown", resetWheel);
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("scrollend", settle);
    window.addEventListener("resize", handleResize);
    return () => {
      root.removeAttribute("data-mobile-motion");
      root.style.removeProperty("--mobile-article-visibility");
      list.style.removeProperty("opacity");
      list.inert = false;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(measureFrame);
      clearTimeout(timer);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      motion.removeEventListener("change", handleResize);
      mobile.removeEventListener("change", handleResize);
      window.removeEventListener("keydown", resetWheel);
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("wheel", wheel, true);
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("scrollend", settle);
      window.removeEventListener("resize", handleResize);
    };
  }, [articles.length, pageScroll]);

  const articleHeight = 230 + (articles.length - 1) * 50;

  return (
    <section
      ref={section}
      className="article-showcase home-featured-articles"
      id="featured-articles"
      data-screen="os"
      data-home-motion="featured-articles"
      data-static={articles.length === 1 ? "true" : undefined}
      style={{ "--article-height": `${articleHeight}vh`, "--article-height-mobile": `${articleHeight}svh` } as CSSProperties}
      aria-labelledby="featured-articles-title"
    >
      <div className="article-showcase__pin">
        <h2 className="article-showcase__heading" id="featured-articles-title">{title}</h2>
        <div className="article-showcase__list">
          <div className="article-showcase__track">
            {articles.map((article, index) => (
              <article
                className="article-showcase__item home-featured__article"
                data-current={index === 0}
                key={article.id}
                style={{ "--distance": index, "--curve": 0, "--strength": index === 0 ? 1 : 0 } as CSSProperties}
                onClick={(event) => {
                  if (event.currentTarget.dataset.current === "true") return;
                  if (section.current?.hasAttribute("data-mobile-motion")) {
                    event.preventDefault();
                    selectArticle(index);
                  }
                }}
              >
                <span className="article-showcase__bar" aria-hidden="true" />
                <div className="article-showcase__card">
                  <Link
                    className="article-showcase__link article-card__title"
                    href={`/articles/${article.slug}`}
                    aria-current={index === 0 ? "true" : undefined}
                    onFocus={(event) => {
                      if (event.currentTarget.matches(":focus-visible")) selectArticle(index);
                    }}
                  >
                    <span>{article.title}</span>
                    <ArrowUpRight aria-hidden="true" strokeWidth={1.5} />
                  </Link>
                  {article.excerpt && <p className="article-showcase__description">{article.excerpt}</p>}
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
