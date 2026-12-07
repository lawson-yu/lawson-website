export type PageScrollMode = "smooth" | "native";

export type PageScrollEasing = (progress: number) => number;

export type PageScrollState = {
  mode: PageScrollMode;
  /** 当前页面垂直滚动位置（px） */
  position: number;
  /** 惯性或平滑滚动的目标位置（px）；原生模式下与 position 一致 */
  targetPosition: number;
  /** 当前是否处于平滑滚动动画中 */
  isSmoothScrolling: boolean;
  /** 底层滚动器是否处于锁定状态 */
  isLocked: boolean;
  /** 底层滚动器是否处于停止状态 */
  isStopped: boolean;
  /** 当前程序化吸附滚动的来源标记；若非标记来源触发则为 null */
  source: string | null;
  /** 是否存在任意程序化滚动来源标记 */
  hasProgrammaticSource: boolean;
};

export type PageScrollToOptions = {
  immediate?: boolean;
  duration?: number;
  easing?: PageScrollEasing;
  force?: boolean;
};

export type PageScrollSnapOptions = {
  source: string;
  duration?: number;
  easing?: PageScrollEasing;
  immediate?: boolean;
};

export type PageScrollController = {
  readonly mode: PageScrollMode;
  /** 立即归零，用于路由切换与回到顶部 */
  resetToTop(): void;
  /** 平滑或立即滚动到指定位置 */
  scrollTo(top: number, options?: PageScrollToOptions): void;
  /** 发起带来源标记的吸附滚动，隐藏底层驱动内部字段 */
  snapTo(top: number, options: PageScrollSnapOptions): void;
  /** 取消当前进行中的程序化滚动 */
  cancel(): void;
  /** 同步滚动条拖动或键盘直跳位置，保持底层适配器与原生位置一致 */
  syncScrollPosition(top: number): void;
  /** 查询当前滚动位置、惯性目标位置与运行状态 */
  getState(): PageScrollState;
};

export type NativeScrollHost = {
  getScrollY(): number;
  getMaxScroll?(): number;
  scrollTo(options: { top: number; left?: number; behavior: "instant" | "smooth" | "auto" }): void;
  setScrollTop?(top: number): void;
  prefersReducedMotion(): boolean;
};

export type LenisDriver = {
  readonly isLocked: boolean;
  readonly isStopped: boolean;
  readonly isScrolling: boolean | "native" | "smooth";
  readonly targetScroll: number;
  readonly scroll?: number;
  readonly userData: Record<string, unknown>;
  scrollTo(
    target: number,
    options?: {
      immediate?: boolean;
      force?: boolean;
      duration?: number;
      easing?: PageScrollEasing;
      userData?: Record<string, unknown>;
    },
  ): void;
  stop(): void;
  start(): void;
};

export const DEFAULT_SCROLL_DURATION = 0.75;
export const PAGE_SCROLL_SOURCE_KEY = "__pageScrollSource";

export function easeOutQuart(progress: number) {
  return 1 - (1 - progress) ** 4;
}

/**
 * 仅在桌面精细指针且未开启减弱动态模式时启用平滑滚动适配器。
 */
export function shouldEnableSmoothScroll(capabilities: {
  desktopFinePointer: boolean;
  noReducedMotion: boolean;
}) {
  return capabilities.desktopFinePointer && capabilities.noReducedMotion;
}

function clampScrollPosition(top: number, nativeHost: NativeScrollHost) {
  const safeTop = Number.isFinite(top) ? Math.max(0, top) : 0;
  const maxScroll = nativeHost.getMaxScroll?.();
  if (typeof maxScroll === "number" && Number.isFinite(maxScroll)) {
    return Math.min(Math.max(0, maxScroll), safeTop);
  }
  return safeTop;
}

function writeNativeScrollPosition(top: number, nativeHost: NativeScrollHost) {
  if (nativeHost.setScrollTop) {
    nativeHost.setScrollTop(top);
    return;
  }
  nativeHost.scrollTo({ top, behavior: "instant" });
}

/**
 * 创建面向浏览器 DOM 的原生滚动宿主，所有窗口访问均延迟到方法调用时执行以兼容 SSR。
 */
export function createBrowserNativeScrollHost(): NativeScrollHost {
  return {
    getScrollY() {
      if (typeof window === "undefined") return 0;
      return window.scrollY;
    },
    getMaxScroll() {
      if (typeof window === "undefined" || typeof document === "undefined") return 0;
      const scrollingElement = document.scrollingElement ?? document.documentElement;
      const clientHeight = scrollingElement.clientHeight || window.innerHeight;
      return Math.max(0, scrollingElement.scrollHeight - clientHeight);
    },
    scrollTo(options) {
      if (typeof window === "undefined") return;
      window.scrollTo(options);
    },
    setScrollTop(top) {
      if (typeof document !== "undefined") {
        const scrollingElement = document.scrollingElement ?? document.documentElement;
        scrollingElement.scrollTop = top;
        return;
      }
      if (typeof window !== "undefined") {
        window.scrollTo({ top, behavior: "instant" });
      }
    },
    prefersReducedMotion() {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    },
  };
}

/**
 * 原生滚动适配器：用于移动端与减弱动态模式，零第三方滚动库开销。
 */
export function createNativeScrollController(nativeHost: NativeScrollHost): PageScrollController {
  const scrollTo = (top: number, options?: PageScrollToOptions) => {
    const target = Math.max(0, top);
    const instant = Boolean(options?.immediate) || nativeHost.prefersReducedMotion();
    nativeHost.scrollTo({
      top: target,
      behavior: instant ? "instant" : "smooth",
    });
  };

  return {
    mode: "native",
    resetToTop() {
      nativeHost.scrollTo({ top: 0, left: 0, behavior: "instant" });
    },
    scrollTo,
    snapTo(top, options) {
      scrollTo(top, { immediate: options.immediate });
    },
    cancel() {
      // 原生滚动不维护额外的程序化动画队列，取消操作保持幂等。
    },
    syncScrollPosition(top) {
      const clamped = clampScrollPosition(top, nativeHost);
      writeNativeScrollPosition(clamped, nativeHost);
    },
    getState() {
      const position = nativeHost.getScrollY();
      return {
        mode: "native",
        position,
        targetPosition: position,
        isSmoothScrolling: false,
        isLocked: false,
        isStopped: false,
        source: null,
        hasProgrammaticSource: false,
      };
    },
  };
}

/**
 * Lenis 平滑滚动适配器：用于桌面精细指针且非减弱动态模式，封装底层状态与双写同步。
 */
export function createLenisScrollController(
  lenis: LenisDriver,
  nativeHost: NativeScrollHost,
): PageScrollController {
  return {
    mode: "smooth",
    resetToTop() {
      // 同时重置 Lenis 与原生滚动位置，避免命中 Activity 缓存或双轨位置漂移。
      lenis.scrollTo(0, { immediate: true, force: true });
      nativeHost.scrollTo({ top: 0, left: 0, behavior: "instant" });
    },
    scrollTo(top, options) {
      const target = Math.max(0, top);
      const instant = Boolean(options?.immediate) || nativeHost.prefersReducedMotion();
      lenis.scrollTo(target, {
        immediate: instant,
        duration: options?.duration ?? DEFAULT_SCROLL_DURATION,
        easing: options?.easing ?? easeOutQuart,
        force: options?.force,
      });
    },
    snapTo(top, options) {
      const target = Math.max(0, top);
      const instant = Boolean(options.immediate) || nativeHost.prefersReducedMotion();
      lenis.scrollTo(target, {
        immediate: instant,
        duration: options.duration ?? DEFAULT_SCROLL_DURATION,
        easing: options.easing ?? easeOutQuart,
        userData: { [PAGE_SCROLL_SOURCE_KEY]: options.source },
      });
    },
    cancel() {
      lenis.stop();
      lenis.start();
    },
    syncScrollPosition(top) {
      const clamped = clampScrollPosition(top, nativeHost);
      lenis.scrollTo(clamped, { immediate: true, force: true });
      writeNativeScrollPosition(clamped, nativeHost);
    },
    getState() {
      const position = nativeHost.getScrollY();
      const targetPosition = Number.isFinite(lenis.targetScroll) ? lenis.targetScroll : position;
      const userData = lenis.userData ?? {};
      const rawSource = userData[PAGE_SCROLL_SOURCE_KEY];
      return {
        mode: "smooth",
        position,
        targetPosition,
        isSmoothScrolling: lenis.isScrolling === "smooth",
        isLocked: Boolean(lenis.isLocked),
        isStopped: Boolean(lenis.isStopped),
        source: typeof rawSource === "string" ? rawSource : null,
        hasProgrammaticSource: Object.keys(userData).length > 0,
      };
    },
  };
}

/**
 * 按当前是否存在 Lenis 驱动实例选择对应适配器。
 */
export function createPageScrollController(options: {
  lenis?: LenisDriver | null;
  nativeHost: NativeScrollHost;
}): PageScrollController {
  if (options.lenis) {
    return createLenisScrollController(options.lenis, options.nativeHost);
  }
  return createNativeScrollController(options.nativeHost);
}
