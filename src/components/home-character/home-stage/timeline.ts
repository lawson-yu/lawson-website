import {
  computeStageScrollFrame,
  isMobileStageActive,
  isTextRingVisible,
  MOBILE_BREAKPOINT_PX,
  scrollAt,
  shouldIgnoreMobileViewportResize,
  type ScrollLayout,
  type ScrollTarget,
  type StageBox,
} from "./scroll";
import { measureHomeTransitionCoordinates } from "./coordinates";

const STATIC_CSS_VARS = [
  "home-hero-opacity",
  "home-hero-visibility",
  "home-hero-shift",
  "home-character-opacity",
] as const;

const WEBGL_CSS_VARS = [
  "hero-veil",
  "transition-veil",
  "cloud-opacity",
  "content-veil",
  "hero-alpha",
  "hero-visibility",
  "hero-scale",
  "idea-out-y",
  "idea-out-opacity",
  "idea-sub-y",
] as const;

export type StageTimeline = {
  readonly box: StageBox;
  readonly visible: boolean;
  readonly pointerEnabled: boolean;
  readonly ringVisible: boolean;
  at(heroY: number): ScrollTarget;
  step(): boolean;
  setStaticFallback(isStatic: boolean): void;
  attachWebgl(wake: () => void): () => void;
  dispose(): void;
};

export function createTimeline(site: HTMLElement, initialStaticFallback = true): StageTimeline {
  const stage = site.querySelector<HTMLElement>(".stage");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const layout: ScrollLayout = { os: 0, transition: 0, projects: 0, vh: innerHeight, width: innerWidth };
  const box: StageBox = { s: 1, tx: 0, ty: 0 };
  let stableViewport: { width: number; height: number } = { width: innerWidth, height: innerHeight };
  let pageBottom = 0;
  let isStaticFallback = initialStaticFallback;
  let webglActive = false;
  let wakeCb: (() => void) | null = null;
  let titleOut: boolean | undefined;
  let reduced: boolean | undefined;
  let y = scrollY;
  let disposed = false;
  let refreshFrame = 0;
  let scrollFrame = 0;

  function clearWebglStyles() {
    stage?.style.removeProperty("transform");
    site.classList.remove("has-timeline", "is-hero-out", "has-entered");
    for (const key of WEBGL_CSS_VARS) {
      site.style.removeProperty(`--${key}`);
    }
    box.ty = 0;
    titleOut = undefined;
    reduced = undefined;
  }

  function updateScroll() {
    y = scrollY;
    const frame = computeStageScrollFrame({
      y,
      layout,
      pageBottom,
      isStaticFallback,
      reducedMotion: motion.matches,
    });

    site.style.setProperty("--home-hero-opacity", String(frame.staticVars.heroOpacity));
    site.style.setProperty("--home-hero-visibility", frame.staticVars.heroVisibility);
    site.style.setProperty("--home-hero-shift", `${frame.staticVars.heroShiftPx}px`);
    site.style.setProperty("--home-character-opacity", String(frame.staticVars.characterOpacity));

    if (!webglActive) return;

    const webgl = frame.webglVars;
    site.style.setProperty("--hero-veil", String(webgl.heroVeil));
    site.style.setProperty("--transition-veil", String(webgl.transitionVeil));
    site.style.setProperty("--content-veil", String(webgl.contentVeil));

    box.ty = webgl.exitY;
    if (stage) stage.style.transform = `translate3d(0, ${webgl.exitY}px, 0)`;
    site.style.setProperty("--cloud-opacity", String(webgl.cloudOpacity));

    if (titleOut !== webgl.titleOut || reduced !== motion.matches) {
      titleOut = webgl.titleOut;
      reduced = motion.matches;
      const out = Number(webgl.titleOut);
      site.style.setProperty("--idea-out-y", motion.matches ? "0%" : `${18 * out}%`);
      site.style.setProperty("--idea-out-opacity", String(1 - out));
      site.style.setProperty("--idea-sub-y", motion.matches ? "0px" : `${12 * out}px`);
    }

    if (y > 0 || site.classList.contains("has-entered")) {
      site.classList.add("has-entered");
      site.classList.toggle("is-hero-out", webgl.heroProgress >= 1);
      site.style.setProperty("--hero-alpha", String(webgl.heroAlpha));
      site.style.setProperty("--hero-visibility", webgl.heroVisibility);
      site.style.setProperty("--hero-scale", String(webgl.heroScale));
    }

    wakeCb?.();
  }

  const schedule = () => {
    if (!scrollFrame) {
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        updateScroll();
      });
    }
  };

  function measure(force = false) {
    const nextViewport = { width: innerWidth, height: innerHeight };

    // 移动端上下滑动时地址栏伸缩只改变 innerHeight，锁定基准视口高度避免布局与 3D 跳变。
    if (!force && shouldIgnoreMobileViewportResize(stableViewport, nextViewport)) {
      layout.vh = stableViewport.height;
    } else {
      stableViewport = nextViewport;
      layout.vh = nextViewport.height;
    }
    layout.width = nextViewport.width;
    pageBottom = site.getBoundingClientRect().bottom + scrollY;

    if (webglActive) {
      const hero = site.querySelector<HTMLElement>('[data-screen="hero"], .home-hero');
      const heroBottom = hero ? hero.getBoundingClientRect().bottom + scrollY : layout.vh;

      const osEl = site.querySelector<HTMLElement>('[data-screen="os"], [data-home-motion="featured-articles"]');
      layout.os = osEl ? osEl.getBoundingClientRect().top + scrollY : heroBottom;

      const transEl = site.querySelector<HTMLElement>('[data-screen="transition"], [data-home-motion="particle-transition"]');
      const mobileTransition = transEl && layout.width < MOBILE_BREAKPOINT_PX && !motion.matches
        ? measureHomeTransitionCoordinates(transEl)
        : null;
      if (mobileTransition) {
        // 与文章滚动轨道和视频转场一起使用 100svh，地址栏开合时进度保持一致。
        layout.vh = mobileTransition.pinHeight || layout.vh;
      }
      const transitionRect = transEl?.getBoundingClientRect();
      layout.transition = mobileTransition?.documentTop ?? (transitionRect ? transitionRect.top + scrollY : layout.os + layout.vh);

      const projEl = site.querySelector<HTMLElement>('[data-screen="projects"], [data-home-motion="home-projects"]');
      // 首页作品区缺席时，转场的退场时机以转场区段的实际底端为准。
      const transitionEnd = transitionRect ? transitionRect.bottom + scrollY : layout.transition + layout.vh;
      layout.projects = projEl ? projEl.getBoundingClientRect().top + scrollY : transitionEnd;

      const procEl = site.querySelector<HTMLElement>('[data-screen="process"], [data-home-motion="process"]');
      layout.process = procEl ? procEl.getBoundingClientRect().top + scrollY : undefined;

      const servEl = site.querySelector<HTMLElement>('[data-screen="services"], .home-services');
      layout.services = servEl ? servEl.getBoundingClientRect().top + scrollY : undefined;

      const aboutFooter = site.querySelector<HTMLElement>(".about-footer");
      if (aboutFooter) {
        layout.footer = aboutFooter.getBoundingClientRect().top + scrollY;
      } else if (document.querySelector(".public-footer")) {
        // .public-footer 在桌面端是 position: sticky; bottom: 0，不能直接取其视口 top。
        const content = site.closest<HTMLElement>(".public-content") ?? site;
        layout.footer = content.getBoundingClientRect().bottom + scrollY;
      } else {
        layout.footer = undefined;
      }
    }

    updateScroll();
  }

  const refresh = () => {
    cancelAnimationFrame(refreshFrame);
    refreshFrame = requestAnimationFrame(() => {
      if (!disposed) measure();
    });
  };
  const onResize = () => {
    // 移动端仅地址栏伸缩引起的高度变化无需触发整页重测。
    if (shouldIgnoreMobileViewportResize(stableViewport, { width: innerWidth, height: innerHeight })) return;
    refresh();
  };

  const resizeObserver = new ResizeObserver(refresh);
  resizeObserver.observe(document.body);
  const mutationObserver = new MutationObserver(refresh);

  measure(true);
  window.addEventListener("scroll", schedule, { passive: true });
  document.fonts.ready.then(() => {
    if (!disposed) refresh();
  });
  window.addEventListener("resize", onResize);
  window.addEventListener("pageshow", refresh);
  motion.addEventListener("change", refresh);

  return {
    box,
    get visible() {
      if (y >= (layout.footer ?? Infinity)) return false;
      return isMobileStageActive(y, layout);
    },
    get pointerEnabled() {
      return (
        y < layout.os + (innerWidth < MOBILE_BREAKPOINT_PX ? 0 : 0.8 * layout.vh) ||
        (y >= layout.transition + 0.5 * layout.vh && y < (layout.process ?? Infinity) - 0.65 * layout.vh)
      );
    },
    get ringVisible() {
      return isTextRingVisible(y, layout);
    },
    at(heroY: number) {
      return scrollAt(y, heroY, layout);
    },
    step() {
      return false;
    },
    setStaticFallback(next: boolean) {
      if (isStaticFallback === next) return;
      isStaticFallback = next;
      if (!disposed) updateScroll();
    },
    attachWebgl(wake: () => void) {
      if (disposed) return () => {};
      webglActive = true;
      wakeCb = wake;
      site.classList.add("has-timeline");
      mutationObserver.observe(site, { childList: true, subtree: true });
      measure(true);
      return () => {
        if (wakeCb !== wake) return;
        webglActive = false;
        wakeCb = null;
        mutationObserver.disconnect();
        clearWebglStyles();
        if (!disposed) updateScroll();
      };
    },
    dispose() {
      disposed = true;
      webglActive = false;
      wakeCb = null;
      cancelAnimationFrame(refreshFrame);
      cancelAnimationFrame(scrollFrame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pageshow", refresh);
      motion.removeEventListener("change", refresh);
      clearWebglStyles();
      for (const key of STATIC_CSS_VARS) {
        site.style.removeProperty(`--${key}`);
      }
    },
  };
}
