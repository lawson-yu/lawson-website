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
    function update() {
      frame = 0;
      if (!home || !layer) return;
      let current: (typeof stills)[number] | "hero" = "hero";
      for (const [section, still] of stages) {
        const bounds = home.querySelector(`[data-screen="${section}"]`)?.getBoundingClientRect();
        if (bounds && bounds.top <= window.innerHeight * 0.22) current = still;
      }
      if (layer.dataset.still !== current) layer.dataset.still = current;
      const end = home.getBoundingClientRect().bottom;
      layer.toggleAttribute("data-at-end", end <= window.innerHeight * 0.2);
      layer.style.setProperty("--still-end-opacity", String(Math.max(0, Math.min(1, (end / window.innerHeight - 0.2) / 0.8))));
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(home);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("pageshow", schedule);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pageshow", schedule);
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
