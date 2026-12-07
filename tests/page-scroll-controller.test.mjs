import assert from "node:assert/strict";
import test from "node:test";
import "./register-paths.mjs";

const {
  DEFAULT_SCROLL_DURATION,
  PAGE_SCROLL_SOURCE_KEY,
  createPageScrollController,
  easeOutQuart,
  shouldEnableSmoothScroll,
} = await import("../src/components/public-site/page-scroll-controller.ts");

function createNativeHostStub({
  scrollY = 0,
  maxScroll = 2400,
  reducedMotion = false,
  withSetScrollTop = true,
} = {}) {
  const calls = [];
  let currentY = scrollY;

  const host = {
    getScrollY() {
      return currentY;
    },
    getMaxScroll() {
      return maxScroll;
    },
    scrollTo(options) {
      calls.push({ kind: "scrollTo", options });
      currentY = options.top;
    },
    prefersReducedMotion() {
      return reducedMotion;
    },
  };

  if (withSetScrollTop) {
    host.setScrollTop = (top) => {
      calls.push({ kind: "setScrollTop", top });
      currentY = top;
    };
  }

  return {
    host,
    calls,
    setScrollY(value) {
      currentY = value;
    },
  };
}

function createLenisStub({
  targetScroll = 0,
  isScrolling = false,
  isLocked = false,
  isStopped = false,
  userData = {},
} = {}) {
  const calls = [];
  const state = {
    targetScroll,
    isScrolling,
    isLocked,
    isStopped,
    userData,
  };

  const driver = {
    get isLocked() {
      return state.isLocked;
    },
    get isStopped() {
      return state.isStopped;
    },
    get isScrolling() {
      return state.isScrolling;
    },
    get targetScroll() {
      return state.targetScroll;
    },
    get userData() {
      return state.userData;
    },
    scrollTo(target, options = {}) {
      calls.push({ kind: "scrollTo", target, options });
      state.targetScroll = target;
      state.userData = options.userData ?? {};
      state.isScrolling = options.immediate ? false : "smooth";
    },
    stop() {
      calls.push({ kind: "stop" });
      state.isStopped = true;
      state.isScrolling = false;
    },
    start() {
      calls.push({ kind: "start" });
      state.isStopped = false;
    },
  };

  return { driver, state, calls };
}

test("平滑滚动仅在桌面精细指针且非减弱动态模式下启用", () => {
  assert.equal(shouldEnableSmoothScroll({ desktopFinePointer: true, noReducedMotion: true }), true);
  assert.equal(shouldEnableSmoothScroll({ desktopFinePointer: false, noReducedMotion: true }), false);
  assert.equal(shouldEnableSmoothScroll({ desktopFinePointer: true, noReducedMotion: false }), false);
  assert.equal(shouldEnableSmoothScroll({ desktopFinePointer: false, noReducedMotion: false }), false);
});

test("Lenis 适配器：立即归零执行双写，平滑定位与减弱动态降级符合契约", () => {
  const nativeStub = createNativeHostStub({ scrollY: 640 });
  const lenisStub = createLenisStub({ targetScroll: 820, isScrolling: "smooth" });
  const controller = createPageScrollController({
    lenis: lenisStub.driver,
    nativeHost: nativeStub.host,
  });

  assert.equal(controller.mode, "smooth");

  controller.resetToTop();
  assert.deepEqual(lenisStub.calls[0], {
    kind: "scrollTo",
    target: 0,
    options: { immediate: true, force: true },
  });
  assert.deepEqual(nativeStub.calls[0], {
    kind: "scrollTo",
    options: { top: 0, left: 0, behavior: "instant" },
  });

  controller.scrollTo(480);
  assert.equal(lenisStub.calls[1].target, 480);
  assert.equal(lenisStub.calls[1].options.immediate, false);
  assert.equal(lenisStub.calls[1].options.duration, DEFAULT_SCROLL_DURATION);
  assert.equal(lenisStub.calls[1].options.easing, easeOutQuart);

  controller.scrollTo(-120, { immediate: true, force: true });
  assert.equal(lenisStub.calls[2].target, 0);
  assert.equal(lenisStub.calls[2].options.immediate, true);
  assert.equal(lenisStub.calls[2].options.force, true);

  const reducedNative = createNativeHostStub({ reducedMotion: true });
  const reducedLenis = createLenisStub();
  const reducedController = createPageScrollController({
    lenis: reducedLenis.driver,
    nativeHost: reducedNative.host,
  });
  reducedController.scrollTo(320);
  assert.equal(reducedLenis.calls[0].options.immediate, true);
});

test("Lenis 适配器：带来源吸附、惯性目标查询、取消滚动与滚动条拖动同步", () => {
  const nativeStub = createNativeHostStub({ scrollY: 500, maxScroll: 2000 });
  const lenisStub = createLenisStub({ targetScroll: 680, isScrolling: "smooth" });
  const controller = createPageScrollController({
    lenis: lenisStub.driver,
    nativeHost: nativeStub.host,
  });

  // 惯性滑行时可查询当前位置与惯性目标位置
  assert.deepEqual(controller.getState(), {
    mode: "smooth",
    position: 500,
    targetPosition: 680,
    isSmoothScrolling: true,
    isLocked: false,
    isStopped: false,
    source: null,
    hasProgrammaticSource: false,
  });

  // 发起带来源标记的吸附滚动
  const customEasing = (t) => t;
  controller.snapTo(920, {
    source: "article-showcase:snap",
    duration: 0.42,
    easing: customEasing,
  });
  assert.equal(lenisStub.calls[0].target, 920);
  assert.equal(lenisStub.calls[0].options.duration, 0.42);
  assert.equal(lenisStub.calls[0].options.easing, customEasing);
  assert.deepEqual(lenisStub.calls[0].options.userData, {
    [PAGE_SCROLL_SOURCE_KEY]: "article-showcase:snap",
  });

  const snappedState = controller.getState();
  assert.equal(snappedState.targetPosition, 920);
  assert.equal(snappedState.isSmoothScrolling, true);
  assert.equal(snappedState.source, "article-showcase:snap");
  assert.equal(snappedState.hasProgrammaticSource, true);

  // 外部自定义 userData 不应伪装成内部 source，但应标记为存在程序化来源
  lenisStub.state.userData = { externalFlag: true };
  lenisStub.state.isLocked = true;
  const externalState = controller.getState();
  assert.equal(externalState.source, null);
  assert.equal(externalState.hasProgrammaticSource, true);
  assert.equal(externalState.isLocked, true);

  // 取消程序化滚动：先 stop 再 start
  controller.cancel();
  assert.deepEqual(
    lenisStub.calls.slice(1).map((item) => item.kind),
    ["stop", "start"],
  );
  assert.equal(controller.getState().isStopped, false);

  // 滚动条拖动同步：钳制越界值并同时同步 Lenis 与原生 scrollTop
  controller.syncScrollPosition(2600);
  assert.deepEqual(lenisStub.calls.at(-1), {
    kind: "scrollTo",
    target: 2000,
    options: { immediate: true, force: true },
  });
  assert.deepEqual(nativeStub.calls.at(-1), {
    kind: "setScrollTop",
    top: 2000,
  });
  assert.equal(controller.getState().position, 2000);
  assert.equal(controller.getState().targetPosition, 2000);
});

test("原生滚动适配器：支持归零、平滑定位、吸附回退、状态查询与滚动条同步", () => {
  const nativeStub = createNativeHostStub({ scrollY: 360, maxScroll: 1500 });
  const controller = createPageScrollController({
    lenis: null,
    nativeHost: nativeStub.host,
  });

  assert.equal(controller.mode, "native");
  assert.deepEqual(controller.getState(), {
    mode: "native",
    position: 360,
    targetPosition: 360,
    isSmoothScrolling: false,
    isLocked: false,
    isStopped: false,
    source: null,
    hasProgrammaticSource: false,
  });

  controller.resetToTop();
  assert.deepEqual(nativeStub.calls[0], {
    kind: "scrollTo",
    options: { top: 0, left: 0, behavior: "instant" },
  });

  controller.scrollTo(720);
  assert.deepEqual(nativeStub.calls[1], {
    kind: "scrollTo",
    options: { top: 720, behavior: "smooth" },
  });

  controller.snapTo(900, { source: "article-showcase:snap", duration: 0.42 });
  assert.deepEqual(nativeStub.calls[2], {
    kind: "scrollTo",
    options: { top: 900, behavior: "smooth" },
  });

  // 取消滚动保持幂等无异常
  assert.doesNotThrow(() => controller.cancel());

  // 滚动条拖动同步钳制到 [0, maxScroll]
  controller.syncScrollPosition(-50);
  assert.deepEqual(nativeStub.calls[3], {
    kind: "setScrollTop",
    top: 0,
  });
  controller.syncScrollPosition(1800);
  assert.deepEqual(nativeStub.calls[4], {
    kind: "setScrollTop",
    top: 1500,
  });

  // 减弱动态模式与无 setScrollTop 宿主回退
  const reducedStub = createNativeHostStub({
    scrollY: 120,
    maxScroll: 1000,
    reducedMotion: true,
    withSetScrollTop: false,
  });
  const reducedController = createPageScrollController({
    nativeHost: reducedStub.host,
  });

  reducedController.scrollTo(400);
  assert.deepEqual(reducedStub.calls[0], {
    kind: "scrollTo",
    options: { top: 400, behavior: "instant" },
  });

  reducedController.syncScrollPosition(600);
  assert.deepEqual(reducedStub.calls[1], {
    kind: "scrollTo",
    options: { top: 600, behavior: "instant" },
  });
});
