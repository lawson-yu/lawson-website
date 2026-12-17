"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  INITIAL_STAGE_LIFECYCLE_STATE,
  LOAD_TIMEOUT_MS,
  readRenderQuality,
  reduceStageLifecycle,
  selectStageView,
  SLOW_LOAD_MS,
} from "@/components/home-character/home-stage/lifecycle";
import { createTimeline, type StageTimeline } from "@/components/home-character/home-stage/timeline";
import "@/components/home-character/home-stage/stage.scss";
import styles from "./home-character-retry.module.scss";
import { WEBGL_OPTIONS } from "./webgl-options";

// three 与 react-three-fiber 体积大，仅在确认挂载 Canvas 后才下载。
const HomeCloudCanvas = dynamic(() => import("./home-character-canvas").then((mod) => mod.HomeCloudCanvas), {
  ssr: false,
});

function supportsHomeWebGL() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2", WEBGL_OPTIONS) as WebGL2RenderingContext | null;
    if (!gl || gl.isContextLost()) return false;

    try {
      // Safari 可能创建上下文，却无法返回着色器精度。
      return [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].every((shader) =>
        [gl.HIGH_FLOAT, gl.MEDIUM_FLOAT].every((precision) =>
          gl.getShaderPrecisionFormat(shader, precision) !== null,
        ),
      );
    } finally {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    return false;
  }
}

export function HomeCharacter({ alt }: { alt: string }) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const timelineRef = useRef<StageTimeline | null>(null);
  const t = useTranslations("Home");
  const [lifecycle, dispatch] = useReducer(reduceStageLifecycle, INITIAL_STAGE_LIFECYCLE_STATE);
  const view = selectStageView(lifecycle);

  const getTimeline = useCallback(() => {
    if (timelineRef.current) return timelineRef.current;
    const root = titleRef.current?.closest<HTMLElement>(".home-page");
    if (!root) return null;
    timelineRef.current = createTimeline(root, true);
    return timelineRef.current;
  }, []);

  useLayoutEffect(() => {
    getTimeline();
    return () => {
      timelineRef.current?.dispose();
      timelineRef.current = null;
      // 首页从路由缓存恢复时，让 Canvas 重新绑定新建的时间线。
      dispatch({ type: "STAGE_HIDDEN" });
    };
  }, [getTimeline]);

  useEffect(() => {
    timelineRef.current?.setStaticFallback(view.stage !== "rendered");
  }, [view.stage]);

  useEffect(() => {
    if (!view.waitingForFrame) return;
    const slowTimer = window.setTimeout(() => dispatch({ type: "SLOW_ELAPSED" }), SLOW_LOAD_MS);
    const timeoutTimer = window.setTimeout(() => dispatch({ type: "LOAD_TIMEOUT" }), LOAD_TIMEOUT_MS);
    return () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(timeoutTimer);
    };
  }, [view.waitingForFrame, view.waitToken]);

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const evaluate = () => {
      if (preference.matches) {
        dispatch({ type: "PREFERENCE_CHANGED", reducedMotion: true });
        return;
      }
      dispatch({ type: "PREFERENCE_CHANGED", reducedMotion: false });
      const profile = readRenderQuality();
      dispatch({
        type: "START_ATTEMPT",
        qualityWebgl: profile.webgl,
        webglSupported: profile.webgl ? supportsHomeWebGL() : false,
        dpr: profile.dpr,
      });
    };

    preference.addEventListener("change", evaluate);
    evaluate();
    return () => {
      preference.removeEventListener("change", evaluate);
    };
  }, [lifecycle.attempt]);

  const degrade = useCallback(() => dispatch({ type: "DEGRADE" }), []);
  const fail = useCallback(() => dispatch({ type: "FAIL" }), []);
  const firstFrame = useCallback(() => dispatch({ type: "FIRST_FRAME" }), []);
  const contextLost = useCallback(() => dispatch({ type: "CONTEXT_LOST" }), []);
  const contextRestored = useCallback(() => dispatch({ type: "CONTEXT_RESTORED" }), []);
  const retry = useCallback(() => dispatch({ type: "RETRY" }), []);

  return (
    <>
    <div className="home-hero__character stage" data-character-stage={view.stage} data-character-slow={view.slow || undefined}>
      <picture>
        <source media="(max-width: 767px)" srcSet="/images/character/static-mobile.webp" />
        <img src="/images/character/static-desktop.webp" alt={alt} fetchPriority="high" />
      </picture>
      <span ref={titleRef} className="hero__title" aria-hidden="true">
        <span className="hero__letters">
          {Array.from("LAWSON", (letter, index) => (
            <span className="hero__letter-mask" key={`${letter}-${index}`}>
              <span className="hero__letter" style={{ animationDelay: `${index * 55}ms` }}>
                {letter}
              </span>
            </span>
          ))}
        </span>
      </span>
      {view.mountCanvas && (
        <HomeCloudCanvas
          attempt={lifecycle.attempt}
          dpr={lifecycle.dpr}
          title={titleRef}
          getTimeline={getTimeline}
          onFirstFrame={firstFrame}
          onContextLost={contextLost}
          onContextRestored={contextRestored}
          onDegrade={degrade}
          onError={fail}
        />
      )}
    </div>
    {view.showRetry && <button type="button" className={styles["home-character__retry"]} onClick={retry}>{t("retry3d")}</button>}
    </>
  );
}
