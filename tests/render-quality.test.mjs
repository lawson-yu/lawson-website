import assert from "node:assert/strict";
import test from "node:test";
import "./register-paths.mjs";

const { MOBILE_MAX_PARTICLES, MOBILE_PARTICLE_SIZE_SCALE, renderQuality } = await import(
  "../src/components/home-character/appearance.ts"
);
const { createGrainGeometry } = await import("../src/components/home-character/cloud-model.ts");
const { isMobileStageActive, mobileStageOpacity } = await import(
  "../src/components/home-character/home-stage/scroll.ts"
);
const { createFrameRateGuard } = await import("../src/app/[locale]/_components/home-character-utils.ts");

test("渲染质量策略区分桌面端、主流移动端与弱设备", () => {
  assert.deepEqual(renderQuality(2, false, 8, 8), {
    dpr: 2,
    liquid: true,
    webgl: true,
    bloom: true,
    textRing: true,
    loadSurface: true,
    maxParticles: null,
    particleSizeScale: 1,
  });

  assert.deepEqual(renderQuality(2, true, 8, 8), {
    dpr: 1.25,
    liquid: false,
    webgl: true,
    bloom: false,
    textRing: false,
    loadSurface: false,
    maxParticles: MOBILE_MAX_PARTICLES,
    particleSizeScale: MOBILE_PARTICLE_SIZE_SCALE,
  });

  assert.deepEqual(renderQuality(2, false, 4, 8), {
    dpr: 1,
    liquid: false,
    webgl: true,
    bloom: true,
    textRing: true,
    loadSurface: true,
    maxParticles: null,
    particleSizeScale: 1,
  });

  assert.equal(renderQuality(2, true, 4, undefined).webgl, true);
  assert.equal(renderQuality(2, true, 2, undefined).webgl, false);
  assert.equal(renderQuality(2, true, 8, 4).webgl, false);
});

test("未报告设备指标沿用正常质量，不按弱设备处理", () => {
  assert.deepEqual(renderQuality(2, false, Number.POSITIVE_INFINITY), {
    dpr: 2,
    liquid: true,
    webgl: true,
    bloom: true,
    textRing: true,
    loadSurface: true,
    maxParticles: null,
    particleSizeScale: 1,
  });
});

test("移动端粒子几何按上限裁减实例数与缓冲长度", () => {
  const positions = new Float32Array(300 * 3);
  const full = createGrainGeometry(positions, null);
  assert.equal(full.instanceCount, 300);
  assert.equal(full.getAttribute("aHome").count, 300);
  full.dispose();

  const reduced = createGrainGeometry(positions, 120);
  assert.equal(reduced.instanceCount, 120);
  assert.equal(reduced.getAttribute("aHome").count, 120);
  reduced.dispose();
});

test("移动端 3D 舞台在进入作品区前淡出暂停，上滑可无缝恢复", () => {
  const mobileLayout = { os: 800, transition: 1600, projects: 3600, vh: 800, width: 390 };
  assert.equal(mobileStageOpacity(0, mobileLayout), 1);
  assert.equal(mobileStageOpacity(2000, mobileLayout), 1);
  assert.equal(isMobileStageActive(2000, mobileLayout), true);

  const midFade = mobileStageOpacity(3360, mobileLayout);
  assert.ok(midFade > 0 && midFade < 1);
  assert.equal(isMobileStageActive(3360, mobileLayout), true);

  assert.equal(mobileStageOpacity(3600, mobileLayout), 0);
  assert.equal(isMobileStageActive(3600, mobileLayout), false);

  // 上滑回到转场区之上重新激活
  assert.equal(isMobileStageActive(2800, mobileLayout), true);

  // 桌面端不受移动端前半段退场边界影响
  const desktopLayout = { ...mobileLayout, width: 1440 };
  assert.equal(mobileStageOpacity(4000, desktopLayout), 1);
  assert.equal(isMobileStageActive(4000, desktopLayout), true);
});

test("运行时帧率守卫仅对持续低帧率降级，忽略切后台长暂停", () => {
  const guard = createFrameRateGuard({ minFps: 20, windowMs: 3000, maxFrameDtMs: 250, minSamples: 25 });

  // 正常 60fps（~16.7ms）持续 4 秒不触发
  for (let i = 0; i < 240; i++) {
    assert.equal(guard.sample(16.7), false);
  }

  // 单次切后台长暂停（1200ms）重置窗口不误触发
  for (let i = 0; i < 40; i++) {
    assert.equal(guard.sample(65), false);
  }
  assert.equal(guard.sample(1200), false);
  assert.equal(guard.sample(65), false);

  // 连续 ~15fps（65ms/帧）持续超过 3000ms 且采样数达标触发降级
  let triggered = false;
  for (let i = 0; i < 50; i++) {
    if (guard.sample(65)) {
      triggered = true;
      break;
    }
  }
  assert.equal(triggered, true);
});
