// 默认颜色采用浅蓝渐变，颜色位置固定为 0 / .32 / 1。
export const APPEARANCE = {
  base: "#FFFFFF",
  middle: "#B8DDEF",
  accent: "#7AAEC8",
  particleSize: 0.005,
  filmGrain: 0.335,
  bloom: { strength: 0.020, radius: 0.9, threshold: 0 },
  liquidStrength: 0.5,
};

export type Appearance = typeof APPEARANCE;

export type RenderQualityProfile = {
  dpr: number;
  liquid: boolean;
  webgl: boolean;
  bloom: boolean;
  textRing: boolean;
  loadSurface: boolean;
  maxParticles: number | null;
  particleSizeScale: number;
};

export const MOBILE_MAX_PARTICLES = 30_000;
export const MOBILE_PARTICLE_SIZE_SCALE = 1.08;

// 移动端走独立轻量化管线；弱设备直接降级静态图，桌面端保留完整特效。
// 注意：iOS Safari 常因反指纹将现代 iPhone 的 hardwareConcurrency 限流为 4，因此移动端仅对 <=2 核或 <=4GB 内存跳过 WebGL。
export function renderQuality(dpr: number, mobile: boolean, cores: number, memory?: number): RenderQualityProfile {
  const low = cores <= 4 || (memory !== undefined && memory <= 4);
  const mobileUnsupported = cores <= 2 || (memory !== undefined && memory <= 4);
  const webgl = !(mobile && mobileUnsupported);
  return {
    dpr: Math.min(dpr, (mobile ? mobileUnsupported : low) ? 1 : mobile ? 1.25 : 2),
    liquid: !low && !mobile,
    webgl,
    bloom: !mobile,
    textRing: webgl,
    loadSurface: !mobile,
    maxParticles: mobile ? MOBILE_MAX_PARTICLES : null,
    particleSizeScale: mobile ? MOBILE_PARTICLE_SIZE_SCALE : 1,
  };
}
