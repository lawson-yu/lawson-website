"use client";

import { useLenis } from "lenis/react";
import type { MouseEvent } from "react";

/**
 * 页脚回到顶部链接，显式重置 Lenis 与原生滚动位置，避免命中 Activity 缓存的隐藏锚点。
 */
export function BackToTopLink({ label }: { label: string }) {
  const lenis = useLenis();

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }

  return (
    <a className="public-footer__top" href="#top" onClick={handleClick}>
      {label}
    </a>
  );
}
