"use client";

import { useLayoutEffect, useRef } from "react";
import styles from "./home-stage-stills.module.scss";

const stills = ["featured", "stars", "process", "services"] as const;
const stages = [
  ["os", "featured"],
  ["transition", "stars"],
  ["projects", "stars"],
  ["process", "process"],
  ["services", "services"],
] as const;

export function HomeStageStills() {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const layer = ref.current;
    const home = layer?.closest<HTMLElement>(".home-page");
    if (!home || !layer) return;

    let frame = 0;
    let measureFrame = 0;
    let homeBottom = 0;
    let vh = window.innerHeight;
    let stageTops: Array<{ still: (typeof stills)[number]; top: number }> = [];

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
      const character = home.querySelector<HTMLElement>(".home-hero__character");
      if (character?.dataset.characterStage === "rendered") return;

      const scroll = window.scrollY;
      let current: (typeof stills)[number] | "hero" = "hero";
      const threshold = scroll + vh * 0.22;
      for (const entry of stageTops) {
        if (entry.top <= threshold) current = entry.still;
      }
      if (layer.dataset.still !== current) layer.dataset.still = current;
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
    const characterEl = home.querySelector<HTMLElement>(".home-hero__character");
    if (characterEl) mutationObserver.observe(characterEl, { attributes: true, attributeFilter: ["data-character-stage"] });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("pageshow", scheduleMeasure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(measureFrame);
      observer.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("pageshow", scheduleMeasure);
    };
  }, []);

  return (
    <div ref={ref} className={`home-stage-stills fixed inset-0 z-0 pointer-events-none ${styles.stills}`} data-still="hero" aria-hidden="true">
      {stills.map((still) => (
        <picture key={still} data-stage-still={still}>
          <source media="(max-width: 767px)" srcSet={`/images/character/${still}-mobile.webp`} />
          <img src={`/images/character/${still}-desktop.webp`} alt="" decoding="async" fetchPriority="low" />
        </picture>
      ))}
    </div>
  );
}
