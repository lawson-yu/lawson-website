"use client";

import { useEffect, useRef, useState } from "react";
import { MOBILE_BREAKPOINT_PX, PARTICLE_ENTRANCE_DISTANCE, mobileArticleHandoff, particleEntrance } from "@/components/home-character/home-stage/scroll";
import { measureHomeTransitionCoordinates } from "@/components/home-character/home-stage/coordinates";
import { usePageScroll } from "@/components/public-site/desktop-smooth-scroll";

const TRANSITION_SCROLL_SOURCE = "home-particle-transition:scene";

const VIDEO_AV1_SRC = "/videos/showreel.av1.mp4";
const VIDEO_H264_SRC = "/videos/showreel.mp4";
const VIDEO_POSTER = "/videos/showreel-poster.jpg";

// 文案和胶囊完成入场后，再展开视频并显示说明。
const EXPAND_START = 0.36;
const EXPAND_END = 0.74;
const HEADLINE_END = 0.6;
const CAPTION_START = 0.65;
const CAPTION_END = 0.82;
const CLICK_EXPAND_TARGET = 0.85;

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
  const pageScroll = usePageScroll();
  const [expanded, setExpanded] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);

  useEffect(() => {
    const section = sectionRef.current;
    const pin = pinRef.current;
    const headline = headlineRef.current;
    const capsule = capsuleRef.current;
    const leadRow = capsule?.parentElement;
    const media = mediaRef.current;
    const video = videoRef.current;
    if (!section || !pin || !headline || !capsule || !leadRow || !media || !video) return;

    video.muted = true;
    video.defaultMuted = true;

    const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
    let anchor: CapsuleAnchor | null = null;
    let rafId = 0;
    let measureRafId = 0;
    let lastExpanded = false;
    let lastOffset = NaN;
    let nearViewport = false;
    let disposed = false;
    let transitionTop = 0;
    let travel = 1;

    const syncPlayback = () => {
      if (nearViewport && !video.hasAttribute("poster")) {
        video.poster = VIDEO_POSTER;
        section.style.setProperty("--transition-poster", `url("${VIDEO_POSTER}")`);
      }
      if (nearViewport && !motionQuery.matches) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    };

    const clearDynamicStyles = () => {
      pin.style.removeProperty("--transition-entrance");
      pin.style.removeProperty("--capsule-pointer-events");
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

      const mobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
      const currentTravel = mobile ? travel : Math.max(1, section.offsetHeight - anchor.pinHeight);
      const offset = clamp(
        mobile ? window.scrollY - transitionTop : -section.getBoundingClientRect().top,
        0,
        currentTravel,
      );
      if (offset === lastOffset) return;
      lastOffset = offset;

      const entrance = window.innerWidth < MOBILE_BREAKPOINT_PX
        ? mobileArticleHandoff(window.scrollY, transitionTop, anchor.pinHeight).copy
        : particleEntrance(offset, window.innerHeight);
      const raw = offset / currentTravel;
      pin.style.setProperty("--transition-entrance", String(entrance));
      pin.style.setProperty("--capsule-pointer-events", entrance > 0.05 ? "auto" : "none");

      const expandProgress = easeInOutCubic(
        clamp((raw - EXPAND_START) / (EXPAND_END - EXPAND_START)),
      );
      const headlineFade = easeOutCubic(
        clamp((raw - EXPAND_START) / (HEADLINE_END - EXPAND_START)),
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
      media.style.height = `calc(${height}px + var(--transition-viewport-growth, 0px) * ${expandProgress})`;
      media.style.borderRadius = `${radius}px`;
      media.style.setProperty("--capsule-ring-alpha", String(ringAlpha));
      media.style.setProperty("--transition-caption-opacity", String(captionProgress));
      media.style.setProperty("--transition-caption-y", `${(1 - captionProgress) * 18}px`);

      const nextExpanded = raw >= EXPAND_START + 0.1;
      if (nextExpanded !== lastExpanded) {
        lastExpanded = nextExpanded;
        setExpanded(nextExpanded);
      }
    };

    const measure = () => {
      if (disposed) return;
      const isReduced = motionQuery.matches;
      setReducedMotion(isReduced);
      lastOffset = NaN;

      if (isReduced) {
        anchor = null;
        clearDynamicStyles();
        setMediaReady(true);
        updateScroll();
        return;
      }

      // 胶囊展开和收回都以标题未缩放、首行未退场时的位置为准。
      const prevTransform = headline.style.transform;
      headline.style.transform = "none";

      const coordinates = window.innerWidth < MOBILE_BREAKPOINT_PX
        ? measureHomeTransitionCoordinates(section, pin)
        : null;
      const pinRect = pin.getBoundingClientRect();
      const capsuleRect = capsule.getBoundingClientRect();
      const leadTransform = getComputedStyle(leadRow).transform;
      const leadOffsetY = leadTransform === "none" ? 0 : new DOMMatrixReadOnly(leadTransform).m42;
      transitionTop = coordinates?.documentTop ?? 0;
      travel = Math.max(1, section.offsetHeight - (coordinates?.pinHeight ?? pinRect.height));

      headline.style.transform = prevTransform;

      if (capsuleRect.width > 0 && pinRect.width > 0) {
        anchor = {
          x: capsuleRect.left - pinRect.left,
          y: capsuleRect.top - pinRect.top - leadOffsetY,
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
      { rootMargin: "50% 0px", threshold: 0 },
    );
    observer.observe(section);

    const resizeObserver = new ResizeObserver(scheduleMeasure);
    resizeObserver.observe(pin);
    resizeObserver.observe(headline);
    resizeObserver.observe(section);
    resizeObserver.observe(document.body);
    const mutationObserver = new MutationObserver(scheduleMeasure);
    mutationObserver.observe(section.closest<HTMLElement>(".home-site") ?? section, { childList: true, subtree: true });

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
      mutationObserver.disconnect();
      window.removeEventListener("scroll", scheduleScroll);
      window.removeEventListener("resize", scheduleMeasure);
      motionQuery.removeEventListener("change", handleMotionChange);
      video.pause();
      clearDynamicStyles();
    };
  }, []);

  useEffect(() => {
    const section = sectionRef.current;
    const pin = pinRef.current;
    const articles = section?.previousElementSibling;
    if (pageScroll.mode !== "smooth" || !section || !pin || !articles?.matches(".article-showcase")) return;

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let lastWheel = -Infinity;
    let lastDirection = 0;

    const moveBetweenScenes = (event: WheelEvent) => {
      const scrollState = pageScroll.getState();
      if (
        motion.matches || scrollState.isStopped || scrollState.isLocked || event.defaultPrevented ||
        !event.cancelable || event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
        (event.target instanceof Element && event.target.closest(
          "input, textarea, select, [contenteditable], dialog, [role=dialog], [data-lenis-prevent], [data-lenis-prevent-wheel], [data-lenis-prevent-vertical]",
        ))
      ) return;

      const top = section.getBoundingClientRect().top;
      const capsuleOffset = PARTICLE_ENTRANCE_DISTANCE * window.innerHeight;
      const articleOffset = articles.matches('[data-static="true"]')
        ? (window.innerHeight + articles.getBoundingClientRect().height) / 2
        : 0.5 * window.innerHeight;
      const direction = Math.sign(event.deltaY);
      const forward = direction > 0;
      const travel = section.offsetHeight - pin.offsetHeight;
      const limit = forward ? capsuleOffset : Math.max(capsuleOffset, travel * EXPAND_START);
      if (top > articleOffset + 2 || top < -limit - 2) return;

      const distance = forward ? top + capsuleOffset : top - articleOffset;
      const atDestination = Math.abs(distance) <= 2;
      const now = performance.now();
      const sameDirection = direction === lastDirection;
      const moving = scrollState.isSmoothScrolling && scrollState.source === TRANSITION_SCROLL_SOURCE;
      const sameGesture = sameDirection && now - lastWheel < 160;
      if (atDestination && !moving && !sameGesture) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      lastWheel = now;
      lastDirection = direction;
      if (moving && sameDirection) return;
      if (atDestination) {
        if (moving) pageScroll.cancel();
        return;
      }

      const destination = window.scrollY + distance;
      pageScroll.snapTo(forward ? Math.ceil(destination) : Math.floor(destination), {
        source: TRANSITION_SCROLL_SOURCE,
        duration: 0.85,
        easing: easeInOutCubic,
      });
    };

    // 同一手势的惯性停在目标画面，新的手势可以继续浏览。
    window.addEventListener("wheel", moveBetweenScenes, { capture: true, passive: false });
    return () => window.removeEventListener("wheel", moveBetweenScenes, true);
  }, [pageScroll]);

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
    pageScroll.scrollTo(targetTop);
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
            <span className="particle-transition__lead">
              <span>{lead}</span>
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
