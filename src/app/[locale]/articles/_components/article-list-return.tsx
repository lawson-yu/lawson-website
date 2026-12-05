"use client";

import type { MouseEvent, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { Link, useRouter } from "@/i18n/navigation";

const returnKey = "article-return-focus";

type ArticleCardLinkProps = {
  href: string;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
};

export function ArticleCardLink({ href, children, className, ariaLabel }: ArticleCardLinkProps) {
  function rememberReturn(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    try {
      window.sessionStorage.setItem(returnKey, "1");
    } catch {
      // 无法使用会话存储时仍允许正常打开文章。
    }
  }

  return (
    <Link className={className} href={href} aria-label={ariaLabel} onClick={rememberReturn}>
      {children}
    </Link>
  );
}

export function ArticleListReturn({ articleSlugs }: { articleSlugs: string[] }) {
  const router = useRouter();
  const beforeRefresh = useRef<string[] | null>(null);

  useEffect(() => {
    function refreshForReturn() {
      try {
        if (!window.sessionStorage.getItem(returnKey)) return;
        window.sessionStorage.removeItem(returnKey);
      } catch {
        return;
      }

      beforeRefresh.current = articleSlugs;
      router.refresh();
    }

    refreshForReturn();
    window.addEventListener("pageshow", refreshForReturn);
    return () => window.removeEventListener("pageshow", refreshForReturn);
  }, [articleSlugs, router]);

  useEffect(() => {
    if (!beforeRefresh.current || beforeRefresh.current === articleSlugs) return;
    beforeRefresh.current = null;

    // 刷新完成后定位，避免浏览器的历史滚动恢复盖过列表页顶部。
    document.querySelector<HTMLElement>(".articles-index__hero h1")?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [articleSlugs]);

  return null;
}
