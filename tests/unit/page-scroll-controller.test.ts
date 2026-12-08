import { describe, expect, test } from "vitest";
import {
  DEFAULT_SCROLL_DURATION,
  PAGE_SCROLL_SOURCE_KEY,
  createPageScrollController,
  easeOutQuart,
  shouldEnableSmoothScroll,
  type LenisDriver,
  type NativeScrollHost,
  type PageScrollEasing,
} from "@/components/public-site/page-scroll-controller";

type NativeCall =
  | { kind: "scrollTo"; options: { top: number; left?: number; behavior: "instant" | "smooth" | "auto" } }
  | { kind: "setScrollTop"; top: number };

type LenisCall =
  | {
      kind: "scrollTo";
      target: number;
      options: {
        immediate?: boolean;
        force?: boolean;
        duration?: number;
        easing?: PageScrollEasing;
        userData?: Record<string, unknown>;
      };
    }
  | { kind: "stop" }
  | { kind: "start" };

function createNativeHostStub({
  scrollY = 0,
  maxScroll = 2400,
  reducedMotion = false,
  withSetScrollTop = true,
}: {
  scrollY?: number;
  maxScroll?: number;
  reducedMotion?: boolean;
  withSetScrollTop?: boolean;
} = {}) {
  const calls: NativeCall[] = [];
  let currentY = scrollY;

  const host: NativeScrollHost = {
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
    setScrollY(value: number) {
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
}: {
  targetScroll?: number;
  isScrolling?: LenisDriver["isScrolling"];
  isLocked?: boolean;
  isStopped?: boolean;
  userData?: Record<string, unknown>;
} = {}) {
  const calls: LenisCall[] = [];
  const state: {
    targetScroll: number;
    isScrolling: LenisDriver["isScrolling"];
    isLocked: boolean;
    isStopped: boolean;
    userData: Record<string, unknown>;
  } = {
    targetScroll,
    isScrolling,
    isLocked,
    isStopped,
    userData,
  };

  const driver: LenisDriver = {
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

describe("页面滚动控制器与适配器", () => {
  test("平滑滚动仅在桌面精细指针且非减弱动态模式下启用", () => {
    expect(shouldEnableSmoothScroll({ desktopFinePointer: true, noReducedMotion: true })).toBe(true);
    expect(shouldEnableSmoothScroll({ desktopFinePointer: false, noReducedMotion: true })).toBe(false);
    expect(shouldEnableSmoothScroll({ desktopFinePointer: true, noReducedMotion: false })).toBe(false);
    expect(shouldEnableSmoothScroll({ desktopFinePointer: false, noReducedMotion: false })).toBe(false);
  });

  test("Lenis 适配器：立即归零执行双写，平滑定位与减弱动态降级符合契约", () => {
    const nativeStub = createNativeHostStub({ scrollY: 640 });
    const lenisStub = createLenisStub({ targetScroll: 820, isScrolling: "smooth" });
    const controller = createPageScrollController({
      lenis: lenisStub.driver,
      nativeHost: nativeStub.host,
    });

    expect(controller.mode).toBe("smooth");

    controller.resetToTop();
    expect(lenisStub.calls[0]).toEqual({
      kind: "scrollTo",
      target: 0,
      options: { immediate: true, force: true },
    });
    expect(nativeStub.calls[0]).toEqual({
      kind: "scrollTo",
      options: { top: 0, left: 0, behavior: "instant" },
    });

    controller.scrollTo(480);
    expect(lenisStub.calls[1]).toEqual({
      kind: "scrollTo",
      target: 480,
      options: {
        immediate: false,
        duration: DEFAULT_SCROLL_DURATION,
        easing: easeOutQuart,
        force: undefined,
      },
    });

    controller.scrollTo(-120, { immediate: true, force: true });
    expect(lenisStub.calls[2]).toMatchObject({
      kind: "scrollTo",
      target: 0,
      options: { immediate: true, force: true },
    });

    const reducedNative = createNativeHostStub({ reducedMotion: true });
    const reducedLenis = createLenisStub();
    const reducedController = createPageScrollController({
      lenis: reducedLenis.driver,
      nativeHost: reducedNative.host,
    });
    reducedController.scrollTo(320);
    expect(reducedLenis.calls[0]).toMatchObject({
      kind: "scrollTo",
      options: { immediate: true },
    });
  });

  test("Lenis 适配器：带来源吸附、惯性目标查询、取消滚动与滚动条拖动同步", () => {
    const nativeStub = createNativeHostStub({ scrollY: 500, maxScroll: 2000 });
    const lenisStub = createLenisStub({ targetScroll: 680, isScrolling: "smooth" });
    const controller = createPageScrollController({
      lenis: lenisStub.driver,
      nativeHost: nativeStub.host,
    });

    // 惯性滑行时可查询当前位置与惯性目标位置
    expect(controller.getState()).toEqual({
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
    const customEasing: PageScrollEasing = (t) => t;
    controller.snapTo(920, {
      source: "article-showcase:snap",
      duration: 0.42,
      easing: customEasing,
    });
    expect(lenisStub.calls[0]).toMatchObject({
      kind: "scrollTo",
      target: 920,
      options: {
        duration: 0.42,
        easing: customEasing,
        userData: { [PAGE_SCROLL_SOURCE_KEY]: "article-showcase:snap" },
      },
    });

    const snappedState = controller.getState();
    expect(snappedState.targetPosition).toBe(920);
    expect(snappedState.isSmoothScrolling).toBe(true);
    expect(snappedState.source).toBe("article-showcase:snap");
    expect(snappedState.hasProgrammaticSource).toBe(true);

    // 外部自定义 userData 不应伪装成内部 source，但应标记为存在程序化来源
    lenisStub.state.userData = { externalFlag: true };
    lenisStub.state.isLocked = true;
    const externalState = controller.getState();
    expect(externalState.source).toBeNull();
    expect(externalState.hasProgrammaticSource).toBe(true);
    expect(externalState.isLocked).toBe(true);

    // 取消程序化滚动：先 stop 再 start
    controller.cancel();
    expect(lenisStub.calls.slice(1).map((item) => item.kind)).toEqual(["stop", "start"]);
    expect(controller.getState().isStopped).toBe(false);

    // 滚动条拖动同步：钳制越界值并同时同步 Lenis 与原生 scrollTop
    controller.syncScrollPosition(2600);
    expect(lenisStub.calls.at(-1)).toEqual({
      kind: "scrollTo",
      target: 2000,
      options: { immediate: true, force: true },
    });
    expect(nativeStub.calls.at(-1)).toEqual({
      kind: "setScrollTop",
      top: 2000,
    });
    expect(controller.getState().position).toBe(2000);
    expect(controller.getState().targetPosition).toBe(2000);
  });

  test("原生滚动适配器：支持归零、平滑定位、吸附回退、状态查询与滚动条同步", () => {
    const nativeStub = createNativeHostStub({ scrollY: 360, maxScroll: 1500 });
    const controller = createPageScrollController({
      lenis: null,
      nativeHost: nativeStub.host,
    });

    expect(controller.mode).toBe("native");
    expect(controller.getState()).toEqual({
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
    expect(nativeStub.calls[0]).toEqual({
      kind: "scrollTo",
      options: { top: 0, left: 0, behavior: "instant" },
    });

    controller.scrollTo(720);
    expect(nativeStub.calls[1]).toEqual({
      kind: "scrollTo",
      options: { top: 720, behavior: "smooth" },
    });

    controller.snapTo(900, { source: "article-showcase:snap", duration: 0.42 });
    expect(nativeStub.calls[2]).toEqual({
      kind: "scrollTo",
      options: { top: 900, behavior: "smooth" },
    });

    // 取消滚动保持幂等无异常
    expect(() => controller.cancel()).not.toThrow();

    // 滚动条拖动同步钳制到 [0, maxScroll]
    controller.syncScrollPosition(-50);
    expect(nativeStub.calls[3]).toEqual({
      kind: "setScrollTop",
      top: 0,
    });
    controller.syncScrollPosition(1800);
    expect(nativeStub.calls[4]).toEqual({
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
    expect(reducedStub.calls[0]).toEqual({
      kind: "scrollTo",
      options: { top: 400, behavior: "instant" },
    });

    reducedController.syncScrollPosition(600);
    expect(reducedStub.calls[1]).toEqual({
      kind: "scrollTo",
      options: { top: 600, behavior: "instant" },
    });
  });
});
