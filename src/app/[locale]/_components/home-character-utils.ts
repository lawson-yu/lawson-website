import { renderQuality } from "@/components/home-character/appearance";

export function readRenderQuality() {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : Number.POSITIVE_INFINITY;
  const mobile = matchMedia("(max-width: 767px), (pointer: coarse)").matches;
  return renderQuality(window.devicePixelRatio || 1, mobile, cores, nav.deviceMemory);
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
