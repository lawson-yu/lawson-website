import { renderQuality } from "@/components/home-character/appearance";

export function isMobileViewport() {
  return matchMedia("(max-width: 767px), (pointer: coarse)").matches;
}

export function readRenderQuality() {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : Number.POSITIVE_INFINITY;
  return renderQuality(window.devicePixelRatio || 1, isMobileViewport(), cores, nav.deviceMemory);
}

// 仅在连续活跃帧窗口内统计平均帧率，忽略切后台或单次长暂停，避免在按需渲染下误降级。
export function createFrameRateGuard(options?: { minFps?: number; windowMs?: number; maxFrameDtMs?: number; minSamples?: number }) {
  const minFps = options?.minFps ?? 20;
  const windowMs = options?.windowMs ?? 3000;
  const maxFrameDtMs = options?.maxFrameDtMs ?? 250;
  const minSamples = options?.minSamples ?? 25;
  let elapsedMs = 0;
  let frames = 0;

  return {
    sample(dtMs: number) {
      if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > maxFrameDtMs) {
        elapsedMs = 0;
        frames = 0;
        return false;
      }
      elapsedMs += dtMs;
      frames += 1;
      if (elapsedMs < windowMs) return false;
      const fps = (frames * 1000) / elapsedMs;
      const shouldDegrade = frames >= minSamples && fps < minFps;
      elapsedMs = 0;
      frames = 0;
      return shouldDegrade;
    },
    reset() {
      elapsedMs = 0;
      frames = 0;
    },
  };
}

export function getHomeCharacterOpacity(scrollY: number, viewportHeight: number, pageBottom: number, isStatic: boolean) {
  const heroProgress = Math.max(0, Math.min(1, scrollY / (viewportHeight * 0.8)));
  const heroEase = heroProgress * heroProgress * (3 - 2 * heroProgress);
  const pageProgress = Math.max(0, Math.min(1, (scrollY + viewportHeight - pageBottom) / (viewportHeight * 0.7)));
  const pageEase = pageProgress * pageProgress * (3 - 2 * pageProgress);

  return {
    hero: 1 - heroEase,
    character: isStatic ? 1 - heroEase : 1 - pageEase,
  };
}
