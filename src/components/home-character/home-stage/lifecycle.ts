import { renderQuality } from "../appearance.ts";

export const SLOW_LOAD_MS = 8_000;
export const LOAD_TIMEOUT_MS = 30_000;

export type CharacterStage = "static-fallback" | "loading" | "rendered";

export type StageLifecycleState = {
  reducedMotion: boolean;
  attempting: boolean;
  rendered: boolean;
  failed: boolean;
  degraded: boolean;
  slow: boolean;
  contextUnavailable: boolean;
  attempt: number;
  dpr: number;
  waitToken: number;
};

export type StageLifecycleEvent =
  | { type: "PREFERENCE_CHANGED"; reducedMotion: boolean }
  | { type: "START_ATTEMPT"; webglSupported: boolean; qualityWebgl: boolean; dpr: number }
  | { type: "SLOW_ELAPSED" }
  | { type: "LOAD_TIMEOUT" }
  | { type: "STAGE_HIDDEN" }
  | { type: "FIRST_FRAME" }
  | { type: "CONTEXT_LOST" }
  | { type: "CONTEXT_RESTORED" }
  | { type: "DEGRADE" }
  | { type: "FAIL" }
  | { type: "RETRY" };

export type StageView = {
  stage: CharacterStage;
  slow: boolean;
  mountCanvas: boolean;
  showRetry: boolean;
  waitingForFrame: boolean;
  waitToken: number;
};

export const INITIAL_STAGE_LIFECYCLE_STATE: StageLifecycleState = {
  reducedMotion: false,
  attempting: false,
  rendered: false,
  failed: false,
  degraded: false,
  slow: false,
  contextUnavailable: false,
  attempt: 0,
  dpr: 1,
  waitToken: 0,
};

function isWaitingForFrame(state: StageLifecycleState) {
  return state.attempting && !state.rendered && !state.failed && !state.degraded && !state.reducedMotion;
}

export function selectStageView(state: StageLifecycleState): StageView {
  const stage: CharacterStage =
    state.reducedMotion || state.failed || state.degraded || state.contextUnavailable
      ? "static-fallback"
      : state.attempting
        ? state.rendered
          ? "rendered"
          : "loading"
        : "static-fallback";

  return {
    stage,
    slow: state.slow,
    mountCanvas:
      state.attempting &&
      !state.degraded &&
      (!state.failed || state.contextUnavailable) &&
      !state.reducedMotion,
    showRetry: state.failed && !state.degraded && !state.reducedMotion,
    waitingForFrame: isWaitingForFrame(state),
    waitToken: state.waitToken,
  };
}

export function reduceStageLifecycle(
  state: StageLifecycleState,
  event: StageLifecycleEvent,
): StageLifecycleState {
  switch (event.type) {
    case "PREFERENCE_CHANGED":
      if (event.reducedMotion) {
        return {
          ...state,
          reducedMotion: true,
          attempting: false,
          rendered: false,
          slow: false,
        };
      }
      if (!state.reducedMotion) return state;
      return {
        ...state,
        reducedMotion: false,
      };

    case "START_ATTEMPT":
      if (state.failed || state.degraded || state.attempting) return state;
      if (!event.qualityWebgl) {
        return {
          ...state,
          reducedMotion: false,
          degraded: true,
          attempting: false,
          rendered: false,
          slow: false,
        };
      }
      if (!event.webglSupported) {
        return {
          ...state,
          reducedMotion: false,
          failed: true,
          attempting: false,
          rendered: false,
          slow: false,
        };
      }
      return {
        ...state,
        reducedMotion: false,
        attempting: true,
        dpr: event.dpr,
        contextUnavailable: false,
        rendered: false,
        slow: false,
        waitToken: state.waitToken + 1,
      };

    case "SLOW_ELAPSED":
      if (!isWaitingForFrame(state) || state.slow) return state;
      return {
        ...state,
        slow: true,
      };

    case "FIRST_FRAME":
      if (state.failed || state.degraded || state.reducedMotion || !state.attempting) return state;
      return {
        ...state,
        rendered: true,
        slow: false,
      };

    case "STAGE_HIDDEN":
      if (!state.attempting) return state;
      return {
        ...state,
        attempting: false,
        rendered: false,
        failed: false,
        slow: false,
        contextUnavailable: false,
        attempt: state.attempt + 1,
      };

    case "LOAD_TIMEOUT":
    case "FAIL":
      if (state.failed || state.degraded) return state;
      return {
        ...state,
        failed: true,
        slow: false,
        rendered: false,
        // 上下文丢失期间超时失败时保留 Canvas 挂载，以便后续接收 webglcontextrestored。
        attempting: state.contextUnavailable ? state.attempting : false,
      };

    case "DEGRADE":
      if (state.degraded) return state;
      return {
        ...state,
        degraded: true,
        attempting: false,
        rendered: false,
        slow: false,
      };

    case "CONTEXT_LOST":
      if (state.degraded || state.reducedMotion) return state;
      return {
        ...state,
        contextUnavailable: true,
        rendered: false,
        slow: false,
        waitToken: state.waitToken + 1,
      };

    case "CONTEXT_RESTORED":
      if (state.degraded || state.reducedMotion) return state;
      return {
        ...state,
        contextUnavailable: false,
        failed: false,
        rendered: false,
        slow: false,
        waitToken: state.waitToken + 1,
      };

    case "RETRY":
      if (!state.failed || state.degraded || state.reducedMotion) return state;
      return {
        ...state,
        contextUnavailable: false,
        failed: false,
        attempting: false,
        rendered: false,
        slow: false,
        attempt: state.attempt + 1,
      };
  }
}

export function isMobileViewport() {
  return matchMedia("(max-width: 767px), (pointer: coarse)").matches;
}

export function readRenderQuality() {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : Number.POSITIVE_INFINITY;
  return renderQuality(window.devicePixelRatio || 1, isMobileViewport(), cores, nav.deviceMemory);
}

// 仅在连续活跃帧窗口内统计平均帧率，忽略切后台或单次长暂停，避免在按需渲染下误降级。
export function createFrameRateGuard(options?: {
  minFps?: number;
  windowMs?: number;
  maxFrameDtMs?: number;
  minSamples?: number;
}) {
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
