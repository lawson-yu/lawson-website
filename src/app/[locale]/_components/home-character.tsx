"use client";

import { Canvas, useFrame, useThree, type CanvasProps } from "@react-three/fiber";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Group, Mesh, NoToneMapping, PerspectiveCamera, SRGBColorSpace, WebGLRenderer } from "three";
import { APPEARANCE, type Appearance } from "@/components/home-character/appearance";
import { createGrainGeometry, flowField, FOV } from "@/components/home-character/cloud-model";
import { createBloom } from "@/components/home-character/home-stage/bloom";
import { disposeSurface, loadCloud } from "@/components/home-character/home-stage/cloud-assets";
import { createCursor } from "@/components/home-character/home-stage/cursor";
import { createTextRing } from "@/components/home-character/home-stage/text-ring";
import { createTimeline } from "@/components/home-character/home-stage/timeline";
import { createGrainMaterial } from "@/components/home-character/particles";
import "@/components/home-character/home-stage/stage.scss";
import styles from "./home-character-retry.module.scss";
import { createFrameRateGuard, getHomeCharacterOpacity, isMobileViewport, readRenderQuality } from "./home-character-utils";

const SLOW_LOAD_MS = 8_000;
const LOAD_TIMEOUT_MS = 30_000;
const WEBGL_OPTIONS = { alpha: true, antialias: false, powerPreference: "high-performance" } as const;
type RendererFactory = Extract<NonNullable<CanvasProps["gl"]>, (...args: never[]) => unknown>;
type RendererOptions = Parameters<RendererFactory>[0];

type Runtime = {
  cursor: ReturnType<typeof createCursor>;
  post: ReturnType<typeof createBloom> | null;
  ring: ReturnType<typeof createTextRing> | null;
  dispose(): void;
};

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

function applyAppearance(cloud: Runtime, appearance: Appearance) {
  cloud.cursor.appearance(appearance);
  if (cloud.post) Object.assign(cloud.post.bloom, appearance.bloom);
}

function CloudScene({
  title,
  onFirstFrame,
  onContextLost,
  onContextRestored,
  onDegrade,
  onError,
}: {
  title: RefObject<HTMLElement | null>;
  onFirstFrame(): void;
  onContextLost(): void;
  onContextRestored(): void;
  onDegrade(): void;
  onError(): void;
}) {
  const { gl, scene, camera, size, invalidate, setFrameloop, setDpr } = useThree();
  const dpr = useThree((state) => state.viewport.dpr);
  const runtime = useRef<Runtime | null>(null);
  const current = useRef(size);
  const appliedSize = useRef<{ width: number; height: number } | null>(null);
  const timeline = useRef<ReturnType<typeof createTimeline> | null>(null);
  const previousTime = useRef<number | null>(null);
  const renderedFrames = useRef(0);
  const lost = useRef(false);
  const reducedMotionRef = useRef(false);
  const mobileRef = useRef(false);
  const frameGuard = useRef(createFrameRateGuard());

  const wake = useCallback(() => {
    if (!document.hidden && !lost.current) invalidate();
  }, [invalidate]);

  const quality = useCallback(() => {
    const mobile = isMobileViewport();
    mobileRef.current = mobile;
    const profile = readRenderQuality();
    if (!profile.webgl) {
      onDegrade();
      return;
    }
    setDpr(profile.dpr);
    runtime.current?.cursor.setParticleSizeScale(profile.particleSizeScale);
    runtime.current?.cursor.setMobileMotion(mobile);
    runtime.current?.cursor.setLiquidEnabled(profile.liquid && gl.extensions.has("EXT_color_buffer_float"));
  }, [gl, onDegrade, setDpr]);

  useEffect(() => {
    current.current = size;
    if (lost.current) return;
    const prev = appliedSize.current;
    // 移动端仅地址栏伸缩导致的轻微高度变化不重建 RenderTarget 与相机缩放。
    if (prev && isMobileViewport() && size.width === prev.width && Math.abs(size.height - prev.height) < 160) {
      return;
    }
    appliedSize.current = { width: size.width, height: size.height };
    quality();
    const cloud = runtime.current;
    if (!cloud) return;
    cloud.cursor.resize(size.width, size.height);
    if (timeline.current) cloud.cursor.target(timeline.current.at(cloud.cursor.heroY), timeline.current.box);
    cloud.post?.resize(size.width, size.height);
    wake();
  }, [size, dpr, quality, wake]);

  useEffect(() => {
    let disposed = false;
    let loading: AbortController | undefined;
    // 路由回访会重新初始化场景，但保留上一次的 ref。
    renderedFrames.current = 0;
    lost.current = gl.getContext().isContextLost();
    const site = gl.domElement.closest<HTMLElement>(".home-site, .home-page");
    const release = () => {
      runtime.current?.dispose();
      runtime.current = null;
      previousTime.current = null;
      site?.classList.remove("has-cloud");
    };
    const choreography = site ? createTimeline(site, wake) : null;
    timeline.current = choreography;
    const fine = matchMedia("(hover: hover) and (pointer: fine)");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = motion.matches;
    const eligible = () => fine.matches && !motion.matches;

    const preferences = () => {
      reducedMotionRef.current = motion.matches;
      quality();
      runtime.current?.cursor.setReduced(motion.matches);
      runtime.current?.cursor.setPointerEnabled(fine.matches);
      previousTime.current = null;
      frameGuard.current.reset();
      wake();
    };
    const leave = () => {
      runtime.current?.cursor.leave();
      wake();
    };
    const move = (event: PointerEvent) => {
      if (!eligible() || !choreography?.pointerEnabled || event.pointerType === "touch" || document.hidden || lost.current) return;
      try {
        runtime.current?.cursor.move(event.clientX, event.clientY, performance.now());
      } catch {
        runtime.current?.cursor.setLiquidEnabled(false);
      }
      wake();
    };
    const pointerout = (event: PointerEvent) => {
      if (!event.relatedTarget) leave();
    };
    const visibility = () => {
      previousTime.current = null;
      frameGuard.current.reset();
      site?.classList.toggle("is-hidden", document.hidden);
      if (document.hidden) runtime.current?.cursor.leave();
      setFrameloop(document.hidden || lost.current ? "never" : "demand");
      wake();
    };

    async function initialize() {
      if (disposed || lost.current) return;
      const request = new AbortController();
      loading = request;
      const disposers: (() => void)[] = [];
      const disposeResources = () => {
        for (const dispose of disposers.splice(0).reverse()) dispose();
      };
      try {
        // 有些驱动能绘制 WebGL 缓冲，却无法把画布合成到页面。
        const sample = document.createElement("canvas");
        sample.width = sample.height = 1;
        const copy = sample.getContext("2d");
        if (copy) {
          gl.setClearColor(0xffffff, 1);
          gl.clear(true, false, false);
          copy.drawImage(gl.domElement, 0, 0, 1, 1, 0, 0, 1, 1);
          gl.setClearColor(0x000000, 0);
          gl.clear(true, false, false);
          if (copy.getImageData(0, 0, 1, 1).data[0] === 0) {
            throw new Error("WebGL 画布无法合成");
          }
        }
        const profile = readRenderQuality();
        if (!profile.webgl) {
          onDegrade();
          return;
        }
        const model = await loadCloud(request.signal, { loadSurface: profile.loadSurface });
        disposers.push(() => disposeSurface(model.surface));
        if (disposed || request.signal.aborted) {
          disposeResources();
          return;
        }

        gl.setClearColor(0x000000, 0);
        gl.outputColorSpace = SRGBColorSpace;
        gl.toneMapping = NoToneMapping;

        const hasFloatColorBuffer = gl.extensions.has("EXT_color_buffer_float");
        const geometry = createGrainGeometry(model.positions, profile.maxParticles);
        disposers.push(() => geometry.dispose());
        const grain = createGrainMaterial(APPEARANCE, hasFloatColorBuffer);
        disposers.push(() => {
          grain.material.dispose();
          grain.zero.dispose();
        });
        const field = flowField(model);
        grain.material.uniforms.uOrigin.value.copy(field.origin);
        grain.material.uniforms.uSpan.value = field.span;
        grain.material.uniforms.uRadius.value = Math.max(model.size.x, model.size.y) * 0.62;
        grain.material.uniforms.uModelScale.value = model.unitScale;

        const points = new Mesh(geometry, grain.material);
        points.frustumCulled = false;
        points.position.copy(model.pivot).negate();

        const rig = new Group();
        const ring = profile.textRing ? createTextRing(model) : null;
        if (ring) disposers.push(() => ring.dispose());
        rig.add(points);
        if (ring) rig.add(ring.group);
        scene.add(rig);
        disposers.push(() => scene.remove(rig));

        const cursor = createCursor(gl, model, rig, points, grain, camera as PerspectiveCamera, title.current);
        disposers.push(() => cursor.dispose());

        let post: ReturnType<typeof createBloom> | null = null;
        if (profile.bloom) {
          try {
            post = createBloom(gl, scene, camera);
            disposers.push(() => post?.dispose());
          } catch {
            post = null;
          }
        }

        runtime.current = { cursor, post, ring, dispose: disposeResources };
        applyAppearance(runtime.current, APPEARANCE);
        quality();
        cursor.setReduced(motion.matches);
        cursor.setPointerEnabled(fine.matches);
        const c = current.current;
        appliedSize.current = { width: c.width, height: c.height };
        cursor.resize(c.width, c.height);
        if (choreography) cursor.target(choreography.at(cursor.heroY), choreography.box, true);
        post?.resize(c.width, c.height);
        site?.classList.add("has-cloud");
        wake();
      } catch {
        disposeResources();
        if (!disposed && !request.signal.aborted) {
          request.abort();
          runtime.current = null;
          site?.classList.remove("has-cloud");
          onError();
        }
      }
    }

    const contextLost = (event: Event) => {
      event.preventDefault();
      lost.current = true;
      loading?.abort();
      setFrameloop("never");
      release();
      renderedFrames.current = 0;
      onContextLost();
    };
    const contextRestored = () => {
      if (disposed || !lost.current) return;
      lost.current = false;
      onContextRestored();
      visibility();
      void initialize();
    };

    const canvas = gl.domElement;
    canvas.addEventListener("webglcontextlost", contextLost);
    canvas.addEventListener("webglcontextrestored", contextRestored);
    if (lost.current) onContextLost();
    queueMicrotask(() => {
      void initialize();
    });
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("blur", leave);
    window.addEventListener("pointercancel", leave);
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("pointerout", pointerout);
    fine.addEventListener("change", preferences);
    motion.addEventListener("change", preferences);
    visibility();

    return () => {
      disposed = true;
      loading?.abort();
      release();
      choreography?.dispose();
      timeline.current = null;
      site?.classList.remove("is-hidden");
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", contextRestored);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("blur", leave);
      window.removeEventListener("pointercancel", leave);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("pointerout", pointerout);
      fine.removeEventListener("change", preferences);
      motion.removeEventListener("change", preferences);
    };
  }, [camera, gl, onContextLost, onContextRestored, onDegrade, onError, quality, scene, setFrameloop, title, wake]);

  useFrame(() => {
    if (document.hidden || lost.current) return;
    const cloud = runtime.current;
    if (!cloud) return;
    if (timeline.current && !timeline.current.visible) {
      gl.setRenderTarget(null);
      gl.clear();
      previousTime.current = null;
      frameGuard.current.reset();
      return;
    }
    try {
      const now = performance.now();
      const rawDtMs = previousTime.current === null ? 0 : now - previousTime.current;
      const dt = Math.min(0.25, previousTime.current === null ? 1 / 60 : rawDtMs / 1000);
      let active = timeline.current?.step() ?? false;
      if (!timeline.current?.pointerEnabled) cloud.cursor.leave();
      if (timeline.current) cloud.cursor.target(timeline.current.at(cloud.cursor.heroY), timeline.current.box);
      active = cloud.cursor.step(dt, now) || active;
      if (cloud.ring) {
        cloud.ring.group.visible = timeline.current?.ringVisible ?? false;
        if (cloud.ring.group.visible && !reducedMotionRef.current) {
          cloud.ring.step(dt);
          active = true;
        }
      }
      if (cloud.post) cloud.post.composer.render(dt);
      else gl.render(scene, camera);
      if (renderedFrames.current < 2) {
        renderedFrames.current += 1;
        if (renderedFrames.current === 2) onFirstFrame();
        else invalidate();
      }
      if (mobileRef.current && renderedFrames.current >= 2) {
        if (active && rawDtMs > 0) {
          if (frameGuard.current.sample(rawDtMs)) {
            onDegrade();
            return;
          }
        } else if (!active) {
          frameGuard.current.reset();
        }
      }
      previousTime.current = active ? now : null;
      if (active) invalidate();
    } catch {
      onError();
    }
  }, 1);

  return null;
}

export function HomeCharacter({ alt }: { alt: string }) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const t = useTranslations("Home");
  const [reducedMotion, setReducedMotion] = useState(false);
  const [attempting, setAttempting] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [failed, setFailed] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [slow, setSlow] = useState(false);
  const [contextUnavailable, setContextUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [dpr, setDpr] = useState(1);
  const failedRef = useRef(false);
  const degradedRef = useRef(false);
  const attemptRef = useRef(false);
  const contextLostRef = useRef(false);
  const timeoutRef = useRef<number | undefined>(undefined);
  const slowRef = useRef<number | undefined>(undefined);
  const stage = reducedMotion || failed || degraded || contextUnavailable ? "static-fallback" : attempting ? rendered ? "rendered" : "loading" : "static-fallback";

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".home-site, .home-page");
    if (!root) return;
    let frame = 0;
    let measureFrame = 0;
    let pageBottom = 0;
    let viewportHeight = window.innerHeight;
    const measure = () => {
      measureFrame = 0;
      viewportHeight = window.innerHeight;
      pageBottom = root.getBoundingClientRect().bottom + window.scrollY;
      update();
    };
    const update = () => {
      frame = 0;
      const scroll = window.scrollY;
      const opacity = getHomeCharacterOpacity(scroll, viewportHeight, pageBottom, stage === "static-fallback");
      root.style.setProperty("--home-hero-opacity", String(opacity.hero));
      root.style.setProperty("--home-hero-visibility", opacity.hero > 0 ? "visible" : "hidden");
      root.style.setProperty("--home-hero-shift", `${-14 * (1 - opacity.hero)}px`);
      root.style.setProperty("--home-character-opacity", String(opacity.character));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const scheduleMeasure = () => {
      if (!measureFrame) measureFrame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(root);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("pageshow", scheduleMeasure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(measureFrame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("pageshow", scheduleMeasure);
      root.style.removeProperty("--home-hero-opacity");
      root.style.removeProperty("--home-hero-visibility");
      root.style.removeProperty("--home-hero-shift");
      root.style.removeProperty("--home-character-opacity");
    };
  }, [stage]);

  const degrade = useCallback(() => {
    if (degradedRef.current) return;
    degradedRef.current = true;
    attemptRef.current = false;
    window.clearTimeout(timeoutRef.current);
    window.clearTimeout(slowRef.current);
    setSlow(false);
    setDegraded(true);
    setAttempting(false);
    setRendered(false);
  }, []);

  const fail = useCallback(() => {
    if (failedRef.current) return;
    failedRef.current = true;
    attemptRef.current = false;
    window.clearTimeout(timeoutRef.current);
    window.clearTimeout(slowRef.current);
    setSlow(false);
    setFailed(true);
    if (!contextLostRef.current) setAttempting(false);
    setRendered(false);
  }, []);

  const firstFrame = useCallback(() => {
    if (failedRef.current) return;
    window.clearTimeout(timeoutRef.current);
    window.clearTimeout(slowRef.current);
    setSlow(false);
    setRendered(true);
  }, []);

  const beginWait = useCallback(() => {
    window.clearTimeout(timeoutRef.current);
    window.clearTimeout(slowRef.current);
    setRendered(false);
    setSlow(false);
    slowRef.current = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    timeoutRef.current = window.setTimeout(fail, LOAD_TIMEOUT_MS);
  }, [fail]);

  const contextLost = useCallback(() => {
    contextLostRef.current = true;
    setContextUnavailable(true);
    beginWait();
  }, [beginWait]);

  const contextRestored = useCallback(() => {
    contextLostRef.current = false;
    setContextUnavailable(false);
    failedRef.current = false;
    setFailed(false);
    beginWait();
  }, [beginWait]);

  const retry = useCallback(() => {
    if (!failedRef.current) return;
    contextLostRef.current = false;
    setContextUnavailable(false);
    failedRef.current = false;
    setFailed(false);
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const start = () => {
      if (failedRef.current || degradedRef.current) return;
      setReducedMotion(false);
      const profile = readRenderQuality();
      if (!profile.webgl) {
        degrade();
        return;
      }
      if (!supportsHomeWebGL()) {
        fail();
        return;
      }
      attemptRef.current = true;
      setDpr(profile.dpr);
      setContextUnavailable(false);
      setAttempting(true);
      beginWait();
    };
    const updatePreference = () => {
      if (preference.matches) {
        attemptRef.current = false;
        window.clearTimeout(timeoutRef.current);
        window.clearTimeout(slowRef.current);
        setSlow(false);
        setReducedMotion(true);
        setAttempting(false);
        setRendered(false);
      } else if (!attemptRef.current) {
        start();
      }
    };

    preference.addEventListener("change", updatePreference);
    updatePreference();
    return () => {
      preference.removeEventListener("change", updatePreference);
      window.clearTimeout(timeoutRef.current);
      window.clearTimeout(slowRef.current);
      attemptRef.current = false;
      contextLostRef.current = false;
    };
  }, [attempt, beginWait, degrade, fail]);

  const createRenderer = useCallback(
    (props: RendererOptions) => {
      try {
        return new WebGLRenderer({ ...props, canvas: props.canvas as HTMLCanvasElement, ...WEBGL_OPTIONS });
      } catch (error) {
        fail();
        throw error;
      }
    },
    [fail],
  );

  return (
    <>
    <div className="home-hero__character stage" data-character-stage={stage} data-character-slow={slow || undefined}>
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
      {attempting && !degraded && (!failed || contextUnavailable) && !reducedMotion && (
        <Canvas
          key={attempt}
          aria-hidden="true"
          className="home-character__canvas home-canvas"
          camera={{ fov: FOV, near: 0.01, far: 40, position: [0, 0, 1] }}
          dpr={dpr}
          fallback={null}
          frameloop="demand"
          gl={createRenderer}
          resize={{ offsetSize: true }}
        >
          <CloudScene title={titleRef} onFirstFrame={firstFrame} onContextLost={contextLost} onContextRestored={contextRestored} onDegrade={degrade} onError={fail} />
        </Canvas>
      )}
    </div>
    {failed && !degraded && !reducedMotion && <button type="button" className={styles["home-character__retry"]} onClick={retry}>{t("retry3d")}</button>}
    </>
  );
}
