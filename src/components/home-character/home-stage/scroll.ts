import type { Pose } from "../cloud-model.ts";

export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const seg = (v: number, a: number, b: number) => clamp((v - a) / (b - a));
export const smooth = (v: number) => { const t = clamp(v); return t * t * (3 - 2 * t); };
export type ScrollLayout = { os: number; transition: number; projects: number; process?: number; services?: number; footer?: number; vh: number; width?: number };
export type ScrollTarget = { pose: Pose; scatter: number; hero: number; dim: number };
export type StageBox = { s: number; tx: number; ty: number };

export const MOBILE_BREAKPOINT_PX = 768;
export const MOBILE_VIEWPORT_LOCK_PX = 160;
export const PARTICLE_ENTRANCE_DISTANCE = 0.5;
export const MOBILE_STAGE_FADE_START = 0.55;
export const MOBILE_STAGE_FADE_END = 0.05;

export function shouldIgnoreMobileViewportResize(
  prev: { width: number; height: number } | null,
  next: { width: number; height: number },
  isMobileLayout = next.width < MOBILE_BREAKPOINT_PX,
) {
  return (
    prev !== null &&
    isMobileLayout &&
    next.width === prev.width &&
    Math.abs(next.height - prev.height) < MOBILE_VIEWPORT_LOCK_PX
  );
}

export function getHomeCharacterOpacity(
  scrollY: number,
  viewportHeight: number,
  pageBottom: number,
  isStatic: boolean,
) {
  const safeHeight = Math.max(1, viewportHeight);
  const heroProgress = clamp(scrollY / (safeHeight * 0.8));
  const heroEase = heroProgress * heroProgress * (3 - 2 * heroProgress);
  const pageProgress = clamp((scrollY + safeHeight - pageBottom) / (safeHeight * 0.7));
  const pageEase = pageProgress * pageProgress * (3 - 2 * pageProgress);

  return {
    hero: 1 - heroEase,
    character: isStatic ? 1 - heroEase : 1 - pageEase,
  };
}

export type StageScrollFrame = {
  staticVars: {
    heroOpacity: number;
    heroVisibility: "visible" | "hidden";
    heroShiftPx: number;
    characterOpacity: number;
  };
  webglVars: {
    heroVeil: number;
    transitionVeil: number;
    contentVeil: number;
    exitY: number;
    cloudOpacity: number;
    titleOut: boolean;
    heroProgress: number;
    heroAlpha: number;
    heroVisibility: "visible" | "hidden";
    heroScale: number;
  };
};

export function computeStageScrollFrame(input: {
  y: number;
  layout: ScrollLayout;
  pageBottom: number;
  isStaticFallback: boolean;
  reducedMotion: boolean;
}): StageScrollFrame {
  const { y, layout, pageBottom, isStaticFallback, reducedMotion } = input;
  const opacity = getHomeCharacterOpacity(y, layout.vh, pageBottom, isStaticFallback);
  const mobile = (layout.width ?? 1024) < MOBILE_BREAKPOINT_PX;
  const progress = mobile
    ? smooth(seg(y, 0, 0.85 * layout.vh))
    : clamp((y - layout.os + 0.8 * layout.vh) / (0.75 * layout.vh));
  const scatter = scrollAt(y, 0, layout).scatter;
  const simple = reducedMotion || mobile;
  const stageFade = mobile ? mobileStageOpacity(y, layout) : 1;
  const exitY = layout.footer === undefined ? 0 : Math.min(0, layout.footer - y - layout.vh);
  const heroAlpha = Math.max(0, 1 - progress);

  return {
    staticVars: {
      heroOpacity: opacity.hero,
      heroVisibility: opacity.hero > 0 ? "visible" : "hidden",
      heroShiftPx: -14 * (1 - opacity.hero),
      characterOpacity: opacity.character,
    },
    webglVars: {
      heroVeil: 1 - progress,
      transitionVeil: 1 - scatter,
      contentVeil: clamp((y - layout.transition) / Math.max(1, layout.projects - layout.transition)),
      exitY,
      cloudOpacity: reducedMotion ? 0.24 : stageFade,
      titleOut: !simple && y >= layout.projects - layout.vh,
      heroProgress: progress,
      heroAlpha,
      heroVisibility: heroAlpha <= 0 ? "hidden" : "visible",
      heroScale: reducedMotion ? 1 : 1 - 0.12 * progress,
    },
  };
}

export function particleEntrance(offset: number, height: number) {
  return smooth(seg(offset, 0, PARTICLE_ENTRANCE_DISTANCE * height));
}

// 使用页面滚动位置与转场文档起点定义唯一坐标，回滑沿同一条曲线。
export function mobileArticleHandoff(scrollY: number, transitionTop: number, height: number) {
  const progress = (scrollY - transitionTop) / Math.max(1, height);
  return {
    articleExit: smooth(seg(progress, -.16, .08)),
    scatter: smooth(seg(progress, -.20, .50)),
    copy: smooth(seg(progress, .14, .50)),
  };
}

// 移动端在粒子转场视频展开完成、即将进入作品区前平滑淡出，随后暂停 WebGL 渲染。
export function mobileStageOpacity(y: number, layout: ScrollLayout) {
  if ((layout.width ?? 1024) >= MOBILE_BREAKPOINT_PX) return 1;
  const start = layout.projects - MOBILE_STAGE_FADE_START * layout.vh;
  const end = layout.projects - MOBILE_STAGE_FADE_END * layout.vh;
  if (end <= start) return y < layout.projects ? 1 : 0;
  return 1 - smooth(seg(y, start, end));
}

export function isMobileStageActive(y: number, layout: ScrollLayout) {
  return mobileStageOpacity(y, layout) > 0.001;
}

export function isTextRingVisible(y: number, layout: ScrollLayout) {
  if (!isMobileStageActive(y, layout)) return false;
  return y >= layout.os + 0.35 * layout.vh && y < layout.transition - 0.2 * layout.vh;
}

export function scrollAt(y: number, heroY: number, layout: ScrollLayout): ScrollTarget {
  const around = (top: number, a: number, b: number) => smooth(seg(y, top + a * layout.vh, top + b * layout.vh));
  const mobile = (layout.width ?? 1024) < MOBILE_BREAKPOINT_PX;
  const inOS = around(layout.os, mobile ? -.65 : 0, .8);
  const recenter = around(layout.transition, mobile ? -.38 : -.3, .1);
  const offset = y - layout.transition;
  const scatter = mobile
    ? mobileArticleHandoff(y, layout.transition, layout.vh).scatter
    : particleEntrance(offset, layout.vh);
  const narrow = (layout.width ?? 1024) < 1100;
  const pose: Pose = {
    x: (mobile ? 0 : .42) * inOS * (1 - recenter),
    y: (heroY + (mobile ? .15 : .334 - heroY) * inOS + (mobile ? .2 * (1 - inOS) : 0)) * (1 - recenter),
    scale: mobile ? 1.2 - .35 * inOS * (1 - recenter) - .3 * (1 - inOS) * (1 - recenter) : 1,
    yaw: -.5 * inOS * (1 - recenter),
    pitch: .18 * inOS * (1 - recenter),
    roll: 0,
  };
  if (layout.process !== undefined && y >= layout.process - layout.vh) {
    const gather = around(layout.process, -1, -.35);
    const process = around(layout.process, -.65, 0);
    const side = layout.services === undefined ? 0 : around(layout.services, -1, 0);
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    return {
      pose: {
        x: mobile ? mix(0, .75, side) : mix((narrow ? .9 : .68) * process, narrow ? .9 : .64, side),
        y: mobile ? mix(heroY * gather, -.05, side) : mix(-.1 * process, .08, side),
        scale: mobile ? 1.2 : mix(mix(1, narrow ? 1.1 : 1.65, process), narrow ? 1.15 : 1.8, side),
        yaw: mobile ? 0 : mix(-.785 * process, -.35, side),
        pitch: mobile ? 0 : mix(.175 * process, .06, side), roll: 0,
      },
      scatter: 1 - gather, hero: 0, dim: .25 * gather + .4 * Math.max(process, side),
    };
  }
  return { pose, scatter, hero: 1 - inOS, dim: 0 };
}
