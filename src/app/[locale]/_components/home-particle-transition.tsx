"use client";

import { useLenis } from "lenis/react";
import { useEffect, useRef, useState } from "react";
import { scrollPageTo } from "./showcase-motion";

const VIDEO_AV1_SRC = "/videos/showreel.av1.mp4";
const VIDEO_H264_SRC = "/videos/showreel.mp4";
const VIDEO_POSTER = "/videos/showreel-poster.jpg";

// 关键滚动节点：短暂停留 -> 平滑铺满全屏 -> 显现左下角文案并保持
const EXPAND_START = 0.1;
const EXPAND_END = 0.66;
const HEADLINE_START = 0.08;
const HEADLINE_END = 0.44;
const CAPTION_START = 0.6;
const CAPTION_END = 0.78;
const CLICK_EXPAND_TARGET = 0.82;

type CapsuleAnchor = {
  x: number;
  y: number;
  width: number;
  height: number;
  pinWidth: number;
  pinHeight: number;
};

function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function lerp(start: number, end: number, t: number) {
  return start + (end - start) * t;
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function easeOutCubic(t: number) {
  return 1 - (1 - t) ** 3;
}

export function HomeParticleTransition({
  lead,
  bridge,
  accent,
  description,
  expandLabel,
}: {
  lead: string;
  bridge: string;
  accent: string;
  description: string;
  expandLabel: string;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const headlineRef = useRef<HTMLHeadingElement>(null);
  const capsuleRef = useRef<HTMLSpanElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const remeasureRef = useRef<(() => void) | null>(null);
  const lenis = useLenis();
  const [expanded, setExpanded] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);

  useEffect(() => {
    const section = sectionRef.current;
    const pin = pinRef.current;
    const headline = headlineRef.current;
    const capsule = capsuleRef.current;
    const media = mediaRef.current;
    const video = videoRef.current;
    if (!section || !pin || !headline || !capsule || !media || !video) return;

    video.muted = true;
    video.defaultMuted = true;

    const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
    let anchor: CapsuleAnchor | null = null;
    let rafId = 0;
    let measureRafId = 0;
    let lastExpanded = false;
    let nearViewport = false;
    let disposed = false;

    const syncPlayback = () => {
      if (nearViewport && !motionQuery.matches) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    };

    const clearDynamicStyles = () => {
      headline.style.removeProperty("opacity");
      headline.style.removeProperty("transform");
      media.style.removeProperty("transform");
      media.style.removeProperty("width");
      media.style.removeProperty("height");
      media.style.removeProperty("border-radius");
      media.style.removeProperty("--capsule-ring-alpha");
      media.style.removeProperty("--transition-caption-opacity");
      media.style.removeProperty("--transition-caption-y");
    };

    const updateScroll = () => {
      rafId = 0;
      if (disposed) return;

      if (motionQuery.matches) {
        clearDynamicStyles();
        if (lastExpanded) {
          lastExpanded = false;
          setExpanded(false);
        }
        return;
      }

      if (!anchor) return;

      const sectionRect = section.getBoundingClientRect();
      const travel = Math.max(1, section.offsetHeight - anchor.pinHeight);
      const raw = clamp(-sectionRect.top / travel);

      const expandProgress = easeInOutCubic(
        clamp((raw - EXPAND_START) / (EXPAND_END - EXPAND_START)),
      );
      const headlineFade = easeOutCubic(
        clamp((raw - HEADLINE_START) / (HEADLINE_END - HEADLINE_START)),
      );
      const captionProgress = easeOutCubic(
        clamp((raw - CAPTION_START) / (CAPTION_END - CAPTION_START)),
      );

      const x = lerp(anchor.x, 0, expandProgress);
      const y = lerp(anchor.y, 0, expandProgress);
      const width = lerp(anchor.width, anchor.pinWidth, expandProgress);
      const height = lerp(anchor.height, anchor.pinHeight, expandProgress);
      const radius = lerp(anchor.height / 2, 0, expandProgress ** 1.35);
      const ringAlpha = clamp(1 - expandProgress * 2.2);

      headline.style.opacity = String(1 - headlineFade);
      headline.style.transform = `scale(${1 - 0.07 * headlineFade})`;

      media.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      media.style.width = `${width}px`;
      media.style.height = `${height}px`;
      media.style.borderRadius = `${radius}px`;
      media.style.setProperty("--capsule-ring-alpha", String(ringAlpha));
      media.style.setProperty("--transition-caption-opacity", String(captionProgress));
      media.style.setProperty("--transition-caption-y", `${(1 - captionProgress) * 18}px`);

      const nextExpanded = raw >= 0.25;
      if (nextExpanded !== lastExpanded) {
        lastExpanded = nextExpanded;
        setExpanded(nextExpanded);
      }
    };

    const measure = () => {
      if (disposed) return;
      const isReduced = motionQuery.matches;
      setReducedMotion(isReduced);

      if (isReduced) {
        anchor = null;
        clearDynamicStyles();
        setMediaReady(true);
        updateScroll();
        return;
      }

      // 测量未缩放的胶囊基准坐标，避免受滚动过程中标题缩放影响
      const prevTransform = headline.style.transform;
      headline.style.transform = "none";

      const pinRect = pin.getBoundingClientRect();
      const capsuleRect = capsule.getBoundingClientRect();

      headline.style.transform = prevTransform;

      if (capsuleRect.width > 0 && pinRect.width > 0) {
        anchor = {
          x: capsuleRect.left - pinRect.left,
          y: capsuleRect.top - pinRect.top,
          width: capsuleRect.width,
          height: capsuleRect.height,
          pinWidth: pinRect.width,
          pinHeight: pinRect.height,
        };
        setMediaReady(true);
      }

      updateScroll();
    };

    const scheduleScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(updateScroll);
    };

    const scheduleMeasure = () => {
      cancelAnimationFrame(measureRafId);
      measureRafId = requestAnimationFrame(measure);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        nearViewport = entries.some((entry) => entry.isIntersecting);
        syncPlayback();
      },
      { rootMargin: "100% 0px 100% 0px", threshold: 0 },
    );
    observer.observe(section);

    const resizeObserver = new ResizeObserver(scheduleMeasure);
    resizeObserver.observe(pin);
    resizeObserver.observe(headline);

    remeasureRef.current = scheduleMeasure;
    measure();
    document.fonts.ready.then(scheduleMeasure);
    window.addEventListener("scroll", scheduleScroll, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    const handleMotionChange = () => {
      syncPlayback();
      scheduleMeasure();
    };
    motionQuery.addEventListener("change", handleMotionChange);

    return () => {
      disposed = true;
      remeasureRef.current = null;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(measureRafId);
      observer.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener("scroll", scheduleScroll);
      window.removeEventListener("resize", scheduleMeasure);
      motionQuery.removeEventListener("change", handleMotionChange);
      video.pause();
      clearDynamicStyles();
    };
  }, []);

  useEffect(() => {
    remeasureRef.current?.();
  }, [lead, bridge, accent]);

  const handleCapsuleClick = () => {
    const section = sectionRef.current;
    const pin = pinRef.current;
    if (!section || !pin) return;

    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      mediaRef.current?.scrollIntoView({ behavior: "auto", block: "center" });
      return;
    }

    const travel = Math.max(1, section.offsetHeight - pin.offsetHeight);
    const targetTop = section.getBoundingClientRect().top + window.scrollY + travel * CLICK_EXPAND_TARGET;
    scrollPageTo(lenis, targetTop);
  };

  return (
    <section
      ref={sectionRef}
      className="particle-transition home-particle-transition"
      data-screen="transition"
      data-home-motion="particle-transition"
      data-media-ready={mediaReady ? "true" : undefined}
      aria-labelledby="home-particle-transition-title"
    >
      <div ref={pinRef} className="particle-transition__pin">
        <div className="particle-transition__copy">
          <h2 ref={headlineRef} id="home-particle-transition-title">
            <span>
              {lead}
              <span ref={capsuleRef} className="particle-transition__capsule">
                <button
                  type="button"
                  className="particle-transition__capsule-btn"
                  aria-label={expandLabel}
                  aria-hidden={expanded || undefined}
                  tabIndex={expanded ? -1 : 0}
                  onClick={handleCapsuleClick}
                />
              </span>
            </span>
            <span>
              {bridge}
              <em>{accent}</em>
            </span>
          </h2>
        </div>

        <div
          ref={mediaRef}
          className="particle-transition__media"
          data-expanded={expanded ? "true" : undefined}
        >
          <video
            ref={videoRef}
            className="particle-transition__video"
            poster={VIDEO_POSTER}
            controls={reducedMotion}
            muted
            loop
            playsInline
            preload="none"
            aria-hidden={!reducedMotion}
          >
            <source src={VIDEO_AV1_SRC} type='video/mp4; codecs="av01.0.08M.08"' />
            <source src={VIDEO_H264_SRC} type="video/mp4" />
          </video>
          <div className="particle-transition__scrim" aria-hidden="true" />
          <p className="particle-transition__caption">{description}</p>
        </div>
      </div>
    </section>
  );
}
