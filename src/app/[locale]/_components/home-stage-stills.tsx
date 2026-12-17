"use client";

import { useLayoutEffect, useRef, useState } from "react";
import styles from "./home-stage-stills.module.scss";

const stills = ["featured", "stars", "process", "services"] as const;
type Still = (typeof stills)[number];
const stages = [
  ["os", "featured"],
  ["transition", "stars"],
  ["projects", "stars"],
  ["process", "process"],
  ["services", "services"],
] as const;

export function HomeStageStills() {
  const ref = useRef<HTMLDivElement>(null);
  const [requestedStills, setRequestedStills] = useState<ReadonlySet<Still>>(() => new Set());

  useLayoutEffect(() => {
    const layer = ref.current;
    const home = layer?.closest<HTMLElement>(".home-page");
    if (!home || !layer) return;

    let frame = 0;
    let measureFrame = 0;
    let homeBottom = 0;
    let vh = window.innerHeight;
    let stageTops: Array<{ still: Still; top: number }> = [];
    const requested = new Set<Still>();
    const character = home.querySelector<HTMLElement>(".home-hero__character");

    function measure() {
      measureFrame = 0;
      if (!home) return;
      const scroll = window.scrollY;
      vh = window.innerHeight;
      homeBottom = home.getBoundingClientRect().bottom + scroll;
      stageTops = [];
      for (const [section, still] of stages) {
        const el = home.querySelector<HTMLElement>(`[data-screen="${section}"]`);
        if (el) stageTops.push({ still, top: el.getBoundingClientRect().top + scroll });
      }
      update();
    }

    function update() {
      frame = 0;
      if (!home || !layer) return;
      // 3D 渲染正常时静态图层已被 CSS 隐藏，跳过滚动更新避免无谓开销。
      if (character?.dataset.characterStage === "rendered") return;

      const scroll = window.scrollY;
      let current: Still | "hero" = "hero";
      let upcoming: Still | undefined;
      const threshold = scroll + vh * 0.22;
      for (const entry of stageTops) {
        if (entry.top <= threshold) current = entry.still;
        else if (!upcoming && entry.top <= scroll + vh * 0.85 && entry.still !== current) upcoming = entry.still;
      }
      const missing = [current, upcoming].filter(
        (still): still is Still => Boolean(still && still !== "hero" && !requested.has(still)),
      );
      if (missing.length) {
        for (const still of missing) requested.add(still);
        setRequestedStills((previous) => new Set([...previous, ...missing]));
      }

      // 快速滚动时，等目标图片可用再切换，保留当前兜底画面。
      const image = layer.querySelector<HTMLImageElement>(`[data-stage-still="${current}"] img`);
      if (current === "hero" || (image?.complete && image.naturalWidth > 0)) {
        layer.dataset.still = current;
      }
      const end = homeBottom - scroll;
      layer.toggleAttribute("data-at-end", end <= vh * 0.2);
      layer.style.setProperty("--still-end-opacity", String(Math.max(0, Math.min(1, (end / vh - 0.2) / 0.8))));
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const scheduleMeasure = () => {
      if (!measureFrame) measureFrame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(home);
    const mutationObserver = new MutationObserver(schedule);
    if (character) mutationObserver.observe(character, { attributes: true, attributeFilter: ["data-character-stage"] });
    layer.addEventListener("load", schedule, true);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("pageshow", scheduleMeasure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(measureFrame);
      observer.disconnect();
      mutationObserver.disconnect();
      layer.removeEventListener("load", schedule, true);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("pageshow", scheduleMeasure);
    };
  }, []);

  return (
    <div ref={ref} className={`home-stage-stills fixed inset-0 z-0 pointer-events-none ${styles.stills}`} data-still="hero" aria-hidden="true">
      {stills.filter((still) => requestedStills.has(still)).map((still) => (
        <picture key={still} data-stage-still={still}>
          <source media="(max-width: 767px)" srcSet={`/images/character/${still}-mobile.webp`} />
          <img src={`/images/character/${still}-desktop.webp`} alt="" decoding="async" fetchPriority="low" />
        </picture>
      ))}
    </div>
  );
}
