import { describe, expect, test } from "vitest";
import {
  MOBILE_MAX_PARTICLES,
  MOBILE_PARTICLE_SIZE_SCALE,
  renderQuality,
} from "@/components/home-character/appearance";
import { createGrainGeometry } from "@/components/home-character/cloud-model";
import {
  createFrameRateGuard,
  INITIAL_STAGE_LIFECYCLE_STATE,
  reduceStageLifecycle,
  selectStageView,
  type StageLifecycleEvent,
  type StageLifecycleState,
} from "@/components/home-character/home-stage/lifecycle";
import {
  computeStageScrollFrame,
  isMobileStageActive,
  isTextRingVisible,
  MOBILE_VIEWPORT_LOCK_PX,
  mobileArticleHandoff,
  mobileStageOpacity,
  scrollAt,
  shouldIgnoreMobileViewportResize,
} from "@/components/home-character/home-stage/scroll";
import { Spring, SPRINGS } from "@/components/home-character/home-stage/spring";

function applyEvents(
  events: StageLifecycleEvent[],
  initial: StageLifecycleState = INITIAL_STAGE_LIFECYCLE_STATE,
) {
  return events.reduce(reduceStageLifecycle, initial);
}

describe("渲染质量、粒子几何与舞台生命周期", () => {
  test("渲染质量策略区分桌面端、主流移动端与弱设备", () => {
    expect(renderQuality(2, false, 8, 8)).toEqual({
      dpr: 2,
      liquid: true,
      webgl: true,
      bloom: true,
      textRing: true,
      loadSurface: true,
      maxParticles: null,
      particleSizeScale: 1,
    });

    expect(renderQuality(2, true, 8, 8)).toEqual({
      dpr: 1.25,
      liquid: false,
      webgl: true,
      bloom: false,
      textRing: true,
      loadSurface: false,
      maxParticles: MOBILE_MAX_PARTICLES,
      particleSizeScale: MOBILE_PARTICLE_SIZE_SCALE,
    });

    expect(renderQuality(2, false, 4, 8)).toEqual({
      dpr: 1,
      liquid: false,
      webgl: true,
      bloom: true,
      textRing: true,
      loadSurface: true,
      maxParticles: null,
      particleSizeScale: 1,
    });

    expect(renderQuality(2, true, 4, undefined).webgl).toBe(true);
    expect(renderQuality(2, true, 4, undefined).textRing).toBe(true);
    expect(renderQuality(2, true, 2, undefined).webgl).toBe(false);
    expect(renderQuality(2, true, 2, undefined).textRing).toBe(false);
    expect(renderQuality(2, true, 8, 4).webgl).toBe(false);
    expect(renderQuality(2, true, 8, 4).textRing).toBe(false);
  });

  test("未报告设备指标沿用正常质量，不按弱设备处理", () => {
    expect(renderQuality(2, false, Number.POSITIVE_INFINITY)).toEqual({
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
    expect(full.instanceCount).toBe(300);
    expect(full.getAttribute("aHome").count).toBe(300);
    full.dispose();

    const reduced = createGrainGeometry(positions, 120);
    expect(reduced.instanceCount).toBe(120);
    expect(reduced.getAttribute("aHome").count).toBe(120);
    reduced.dispose();
  });

  test("移动端 3D 舞台在进入作品区前淡出暂停，上滑可无缝恢复", () => {
    const mobileLayout = { os: 800, transition: 1600, projects: 3600, vh: 800, width: 390 };
    expect(mobileStageOpacity(0, mobileLayout)).toBe(1);
    expect(mobileStageOpacity(2000, mobileLayout)).toBe(1);
    expect(isMobileStageActive(2000, mobileLayout)).toBe(true);

    const midFade = mobileStageOpacity(3360, mobileLayout);
    expect(midFade).toBeGreaterThan(0);
    expect(midFade).toBeLessThan(1);
    expect(isMobileStageActive(3360, mobileLayout)).toBe(true);

    expect(mobileStageOpacity(3600, mobileLayout)).toBe(0);
    expect(isMobileStageActive(3600, mobileLayout)).toBe(false);

    // 上滑回到转场区之上重新激活
    expect(isMobileStageActive(2800, mobileLayout)).toBe(true);

    // 桌面端不受移动端前半段退场边界影响
    const desktopLayout = { ...mobileLayout, width: 1440 };
    expect(mobileStageOpacity(4000, desktopLayout)).toBe(1);
    expect(isMobileStageActive(4000, desktopLayout)).toBe(true);
  });

  test("移动端与桌面端仅在文章阶段活跃窗口内显示 3D 文字环", () => {
    const mobileLayout = { os: 800, transition: 2400, projects: 4400, vh: 800, width: 390 };
    expect(isTextRingVisible(0, mobileLayout)).toBe(false);
    expect(isTextRingVisible(800 + 0.34 * 800, mobileLayout)).toBe(false);
    expect(isTextRingVisible(800 + 0.35 * 800, mobileLayout)).toBe(true);
    expect(isTextRingVisible(1600, mobileLayout)).toBe(true);
    expect(isTextRingVisible(2400 - 0.2 * 800, mobileLayout)).toBe(false);
    expect(isTextRingVisible(4400, mobileLayout)).toBe(false);

    const desktopLayout = { ...mobileLayout, width: 1440 };
    expect(isTextRingVisible(1600, desktopLayout)).toBe(true);
    expect(isTextRingVisible(2400, desktopLayout)).toBe(false);
  });

  test("移动端人物姿态弹簧无过冲，可在短时间内收敛停帧", () => {
    const poseDampingRatio = SPRINGS.MOBILE_POSE.c / (2 * Math.sqrt(SPRINGS.MOBILE_POSE.k));
    expect(SPRINGS.MOBILE_POSE.k).toBeGreaterThan(SPRINGS.POSE.k);
    expect(poseDampingRatio).toBeGreaterThanOrEqual(0.98);

    const simulateToSettle = (cfg: { k: number; c: number }) => {
      const spring = new Spring(0, cfg.k, cfg.c);
      spring.t = 1;
      const dt = 1 / 60;
      let frames = 0;
      let maxOvershoot = 0;
      while (frames < 300) {
        frames += 1;
        const active = spring.step(dt);
        maxOvershoot = Math.max(maxOvershoot, spring.x - 1);
        if (!active) return { settled: true, seconds: frames * dt, maxOvershoot };
      }
      return { settled: false, seconds: frames * dt, maxOvershoot };
    };

    const mobilePose = simulateToSettle(SPRINGS.MOBILE_POSE);
    expect(mobilePose.settled).toBe(true);
    expect(mobilePose.seconds).toBeLessThan(1.5);
    expect(mobilePose.maxOvershoot).toBeLessThanOrEqual(1e-4);
  });

  test("最后一篇仍可读时人物开始散开，文字退场后再引入转场文案", () => {
    const layout = { os: 800, transition: 2640, projects: 4400, vh: 800, width: 390 };
    const scrollY = layout.transition - 80;
    const overlap = mobileArticleHandoff(scrollY, layout.transition, layout.vh);
    expect(overlap.articleExit).toBeCloseTo(0.15625);
    expect(overlap.copy).toBe(0);
    expect(overlap.scatter).toBeCloseTo(19 / 343);
    expect(scrollAt(scrollY, 0, layout).scatter).toBeCloseTo(19 / 343);

    const forward = mobileArticleHandoff(layout.transition + 280, layout.transition, layout.vh);
    expect(forward.articleExit).toBe(1);
    expect(forward.copy).toBeCloseTo(539 / 864);
    expect(forward.scatter).toBeCloseTo(605 / 686);
    expect(mobileArticleHandoff(layout.transition + 400, layout.transition, layout.vh).scatter).toBe(1);

    const reverse = [
      mobileArticleHandoff(layout.transition + 400, layout.transition, layout.vh),
      mobileArticleHandoff(layout.transition + 280, layout.transition, layout.vh),
      mobileArticleHandoff(scrollY, layout.transition, layout.vh),
    ];
    expect(reverse[0].scatter).toBe(1);
    expect(reverse[1].scatter).toBeCloseTo(605 / 686);
    expect(reverse[2].articleExit).toBeCloseTo(0.15625);
    expect(reverse[2].scatter).toBeCloseTo(19 / 343);
  });

  test("运行时帧率守卫仅对持续低帧率降级，忽略切后台长暂停", () => {
    const guard = createFrameRateGuard({ minFps: 20, windowMs: 3000, maxFrameDtMs: 250, minSamples: 25 });

    // 正常 60fps（~16.7ms）持续 4 秒不触发
    for (let i = 0; i < 240; i++) {
      expect(guard.sample(16.7)).toBe(false);
    }

    // 单次切后台长暂停（1200ms）重置窗口不误触发
    for (let i = 0; i < 40; i++) {
      expect(guard.sample(65)).toBe(false);
    }
    expect(guard.sample(1200)).toBe(false);
    expect(guard.sample(65)).toBe(false);

    // 连续 ~15fps（65ms/帧）持续超过 3000ms 且采样数达标触发降级
    let triggered = false;
    for (let i = 0; i < 50; i++) {
      if (guard.sample(65)) {
        triggered = true;
        break;
      }
    }
    expect(triggered).toBe(true);
  });

  test("舞台生命周期状态机覆盖慢加载、超时失败与重试恢复", () => {
    const loading = applyEvents([
      { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 2 },
      { type: "SLOW_ELAPSED" },
    ]);
    expect(selectStageView(loading)).toEqual({
      stage: "loading",
      slow: true,
      mountCanvas: true,
      showRetry: false,
      waitingForFrame: true,
      waitToken: 1,
    });

    const timedOut = reduceStageLifecycle(loading, { type: "LOAD_TIMEOUT" });
    expect(selectStageView(timedOut)).toEqual({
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
    expect(retried.attempt).toBe(1);
    expect(retried.dpr).toBe(1.5);
    expect(selectStageView(retried)).toEqual({
      stage: "rendered",
      slow: false,
      mountCanvas: true,
      showRetry: false,
      waitingForFrame: false,
      waitToken: 2,
    });
  });

  test("离开首页时结束当前渲染尝试，返回后等待新画布的首帧", () => {
    const start = { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 1.25 } as const;
    const rendered = applyEvents([start, { type: "FIRST_FRAME" }]);
    const hidden = reduceStageLifecycle(rendered, { type: "STAGE_HIDDEN" });

    expect(selectStageView(hidden)).toMatchObject({ stage: "static-fallback", mountCanvas: false });
    const returned = reduceStageLifecycle(hidden, start);
    expect(returned.attempt).toBeGreaterThan(rendered.attempt);
    expect(selectStageView(returned)).toMatchObject({ stage: "loading", mountCanvas: true, waitingForFrame: true });
  });

  test("舞台生命周期状态机在上下文丢失期间保活 Canvas 并允许恢复", () => {
    const lostAndTimedOut = applyEvents([
      { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 2 },
      { type: "FIRST_FRAME" },
      { type: "CONTEXT_LOST" },
      { type: "LOAD_TIMEOUT" },
    ]);
    const lostView = selectStageView(lostAndTimedOut);
    expect(lostView.stage).toBe("static-fallback");
    expect(lostView.mountCanvas).toBe(true);
    expect(lostView.showRetry).toBe(true);
    expect(lostView.waitingForFrame).toBe(false);

    const restored = applyEvents(
      [{ type: "CONTEXT_RESTORED" }, { type: "FIRST_FRAME" }],
      lostAndTimedOut,
    );
    expect(selectStageView(restored)).toEqual({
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
      { type: "STAGE_HIDDEN" },
      { type: "RETRY" },
      { type: "START_ATTEMPT", qualityWebgl: true, webglSupported: true, dpr: 1.25 },
    ]);
    expect(selectStageView(degraded)).toEqual({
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
    expect(selectStageView(reduced)).toEqual({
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
    expect(selectStageView(resumed).stage).toBe("loading");
    expect(selectStageView(resumed).mountCanvas).toBe(true);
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
    expect(topStatic.staticVars.heroOpacity).toBe(1);
    expect(topStatic.staticVars.characterOpacity).toBe(1);
    expect(topStatic.staticVars.heroVisibility).toBe("visible");

    const scrolledStatic = computeStageScrollFrame({
      y: 900,
      layout: desktopLayout,
      pageBottom: 4200,
      isStaticFallback: true,
      reducedMotion: false,
    });
    expect(scrolledStatic.staticVars.heroOpacity).toBe(0);
    expect(scrolledStatic.staticVars.characterOpacity).toBe(0);
    expect(scrolledStatic.staticVars.heroVisibility).toBe("hidden");
    expect(scrolledStatic.staticVars.heroShiftPx).toBe(-14);

    const scrolledWebgl = computeStageScrollFrame({
      y: 2200,
      layout: desktopLayout,
      pageBottom: 4200,
      isStaticFallback: false,
      reducedMotion: false,
    });
    expect(scrolledWebgl.staticVars.characterOpacity).toBe(1);
    expect(scrolledWebgl.webglVars.titleOut).toBe(true);
    expect(scrolledWebgl.webglVars.cloudOpacity).toBe(1);

    const prevMobile = { width: 390, height: 844 };
    expect(
      shouldIgnoreMobileViewportResize(prevMobile, { width: 390, height: 844 - (MOBILE_VIEWPORT_LOCK_PX - 1) }),
    ).toBe(true);
    expect(
      shouldIgnoreMobileViewportResize(prevMobile, { width: 390, height: 844 - MOBILE_VIEWPORT_LOCK_PX }),
    ).toBe(false);
    expect(shouldIgnoreMobileViewportResize(prevMobile, { width: 844, height: 390 })).toBe(false);
    expect(shouldIgnoreMobileViewportResize({ width: 1440, height: 900 }, { width: 1440, height: 820 })).toBe(false);
  });
});
