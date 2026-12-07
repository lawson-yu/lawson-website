import assert from "node:assert/strict";
import test from "node:test";
import "./register-paths.mjs";

const { MOBILE_MAX_PARTICLES, MOBILE_PARTICLE_SIZE_SCALE, renderQuality } = await import(
  "../src/components/home-character/appearance.ts"
);
const { createGrainGeometry } = await import("../src/components/home-character/cloud-model.ts");
const {
  computeStageScrollFrame,
  isMobileStageActive,
  MOBILE_VIEWPORT_LOCK_PX,
  mobileStageOpacity,
  shouldIgnoreMobileViewportResize,
} = await import("../src/components/home-character/home-stage/scroll.ts");
const {
  createFrameRateGuard,
  INITIAL_STAGE_LIFECYCLE_STATE,
  reduceStageLifecycle,
  selectStageView,
} = await import("../src/components/home-character/home-stage/lifecycle.ts");

function applyEvents(events, initial = INITIAL_STAGE_LIFECYCLE_STATE) {
  return events.reduce(reduceStageLifecycle, initial);
}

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

test("舞台生命周期状态机覆盖慢加载、超时失败与重试恢复", () => {
  const loading = applyEvents([
    { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 2 },
    { type: "SLOW_ELAPSED" },
  ]);
  assert.deepEqual(selectStageView(loading), {
    stage: "loading",
    slow: true,
    mountCanvas: true,
    showRetry: false,
    waitingForFrame: true,
    waitToken: 1,
  });

  const timedOut = reduceStageLifecycle(loading, { type: "LOAD_TIMEOUT" });
  assert.deepEqual(selectStageView(timedOut), {
    stage: "static-fallback",
    slow: false,
    mountCanvas: false,
    showRetry: true,
    waitingForFrame: false,
    waitToken: 1,
  });

  const retried = applyEvents(
    [
      { type: "RETRY" },
      { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 1.5 },
      { type: "FIRST_FRAME" },
    ],
    timedOut,
  );
  assert.equal(retried.attempt, 1);
  assert.equal(retried.dpr, 1.5);
  assert.deepEqual(selectStageView(retried), {
    stage: "rendered",
    slow: false,
    mountCanvas: true,
    showRetry: false,
    waitingForFrame: false,
    waitToken: 2,
  });
});

test("舞台生命周期状态机在上下文丢失期间保活 Canvas 并允许恢复", () => {
  const lostAndTimedOut = applyEvents([
    { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 2 },
    { type: "FIRST_FRAME" },
    { type: "CONTEXT_LOST" },
    { type: "LOAD_TIMEOUT" },
  ]);
  const lostView = selectStageView(lostAndTimedOut);
  assert.equal(lostView.stage, "static-fallback");
  assert.equal(lostView.mountCanvas, true);
  assert.equal(lostView.showRetry, true);
  assert.equal(lostView.waitingForFrame, false);

  const restored = applyEvents(
    [{ type: "CONTEXT_RESTORED" }, { type: "FIRST_FRAME" }],
    lostAndTimedOut,
  );
  assert.deepEqual(selectStageView(restored), {
    stage: "rendered",
    slow: false,
    mountCanvas: true,
    showRetry: false,
    waitingForFrame: false,
    waitToken: 3,
  });
});

test("舞台生命周期状态机确保永久降级不可重试且 reduced-motion 可暂停与恢复", () => {
  const degraded = applyEvents([
    { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 1.25 },
    { type: "DEGRADE" },
    { type: "RETRY" },
    { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 1.25 },
  ]);
  assert.deepEqual(selectStageView(degraded), {
    stage: "static-fallback",
    slow: false,
    mountCanvas: false,
    showRetry: false,
    waitingForFrame: false,
    waitToken: 1,
  });

  const reduced = applyEvents([
    { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 2 },
    { type: "FIRST_FRAME" },
    { type: "PREFERENCE_CHANGED", reducedMotion: true },
  ]);
  assert.deepEqual(selectStageView(reduced), {
    stage: "static-fallback",
    slow: false,
    mountCanvas: false,
    showRetry: false,
    waitingForFrame: false,
    waitToken: 1,
  });

  const resumed = applyEvents(
    [
      { type: "PREFERENCE_CHANGED", reducedMotion: false },
      { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 2 },
    ],
    reduced,
  );
  assert.equal(selectStageView(resumed).stage, "loading");
  assert.equal(selectStageView(resumed).mountCanvas, true);
});

test("统一舞台滚动编排输出静态/3D CSS 变量并锁定移动端地址栏高度变化", () => {
  const desktopLayout = { os: 900, transition: 1800, projects: 2800, footer: 4200, vh: 900, width: 1440 };
  const topStatic = computeStageScrollFrame({
    y: 0,
    layout: desktopLayout,
    pageBottom: 4200,
    isStaticFallback: true,
    reducedMotion: false,
  });
  assert.equal(topStatic.staticVars.heroOpacity, 1);
  assert.equal(topStatic.staticVars.characterOpacity, 1);
  assert.equal(topStatic.staticVars.heroVisibility, "visible");

  const scrolledStatic = computeStageScrollFrame({
    y: 900,
    layout: desktopLayout,
    pageBottom: 4200,
    isStaticFallback: true,
    reducedMotion: false,
  });
  assert.equal(scrolledStatic.staticVars.heroOpacity, 0);
  assert.equal(scrolledStatic.staticVars.characterOpacity, 0);
  assert.equal(scrolledStatic.staticVars.heroVisibility, "hidden");
  assert.equal(scrolledStatic.staticVars.heroShiftPx, -14);

  const scrolledWebgl = computeStageScrollFrame({
    y: 2200,
    layout: desktopLayout,
    pageBottom: 4200,
    isStaticFallback: false,
    reducedMotion: false,
  });
  assert.equal(scrolledWebgl.staticVars.characterOpacity, 1);
  assert.equal(scrolledWebgl.webglVars.titleOut, true);
  assert.equal(scrolledWebgl.webglVars.cloudOpacity, 1);

  const prevMobile = { width: 390, height: 844 };
  assert.equal(
    shouldIgnoreMobileViewportResize(prevMobile, { width: 390, height: 844 - (MOBILE_VIEWPORT_LOCK_PX - 1) }),
    true,
  );
  assert.equal(
    shouldIgnoreMobileViewportResize(prevMobile, { width: 390, height: 844 - MOBILE_VIEWPORT_LOCK_PX }),
    false,
  );
  assert.equal(shouldIgnoreMobileViewportResize(prevMobile, { width: 844, height: 390 }), false);
  assert.equal(shouldIgnoreMobileViewportResize({ width: 1440, height: 900 }, { width: 1440, height: 820 }), false);
});
