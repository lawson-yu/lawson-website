"use client";

import type { MouseEvent } from "react";
import { usePageScroll } from "./desktop-smooth-scroll";

/**
 * 页脚回到顶部链接，通过统一页面滚动控制器立即归零，避免命中 Activity 缓存的隐藏锚点。
 */
export function BackToTopLink({ label }: { label: string }) {
  const pageScroll = usePageScroll();

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    pageScroll.resetToTop();
  }

  return (
    <a className="public-footer__top" href="#top" onClick={handleClick}>
      {label}
    </a>
  );
}
