"use client";

import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";
import { usePageScroll } from "@/components/public-site/desktop-smooth-scroll";
import { Link } from "@/i18n/navigation";
import {
  articleScroll,
  resolveMobileArticleEntered,
} from "./showcase-motion";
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

  const selectArticle = (index: number) => {
    const root = section.current;
    if (!root || articles.length < 2) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root.querySelectorAll<HTMLAnchorElement>(".article-showcase__link")[index]?.scrollIntoView({ block: "center" });
      return;
    }
    const top = root.getBoundingClientRect().top + window.scrollY + (0.8 + index * 0.5) * window.innerHeight;
    if (matchMedia("(max-width: 767px)").matches) {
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
    let frame = 0;
    let pointerDown = false;
    let pendingSettle = false;
    let lastWheel = -Infinity;
    let wheelDirection = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastReveal = NaN;
    let lastProgress = NaN;
    let lastCurrent = -1;
    let mobileEntered = false;

    const update = () => {
      frame = 0;
      if (motion.matches || items.length < 2) {
        pendingSettle = false;
        mobileEntered = false;
        list.style.removeProperty("opacity");
        list.style.removeProperty("transform");
        list.inert = false;
        root.style.removeProperty("--article-veil");
        delete root.dataset.mobileEntered;
        lastReveal = NaN;
        lastProgress = NaN;
        lastCurrent = -1;
        return;
      }

      const offset = -root.getBoundingClientRect().top;
      const vh = window.innerHeight;
      const { progress, reveal } = articleScroll(offset, vh, items.length);

      if (mobile.matches) {
        const nextEntered = resolveMobileArticleEntered(offset, vh, items.length, mobileEntered);
        if (nextEntered !== mobileEntered || root.dataset.mobileEntered === undefined) {
          mobileEntered = nextEntered;
          root.dataset.mobileEntered = mobileEntered ? "true" : "false";
        }
        list.style.removeProperty("opacity");
        list.style.removeProperty("transform");
        list.inert = !mobileEntered;
        root.style.removeProperty("--article-veil");
        lastReveal = NaN;
      } else {
        if (root.dataset.mobileEntered !== undefined) {
          delete root.dataset.mobileEntered;
          mobileEntered = false;
        }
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
      lastProgress = NaN;
      lastCurrent = -1;
      update();
    };
    update();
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
      cancelAnimationFrame(frame);
      clearTimeout(timer);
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

  const articleHeight = articles.length === 1 ? "auto" : `${230 + (articles.length - 1) * 50}vh`;

  return (
    <section
      ref={section}
      className="article-showcase home-featured-articles"
      id="featured-articles"
      data-screen="os"
      data-home-motion="featured-articles"
      data-static={articles.length === 1 ? "true" : undefined}
      style={{ "--article-height": articleHeight } as CSSProperties}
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
                  if (matchMedia("(max-width: 767px)").matches) {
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
