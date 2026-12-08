"use client";

import type { MouseEvent, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { Link, useRouter } from "@/i18n/navigation";

const returnKey = "article-return-focus";

type ArticleReturn = {
  href: string;
  source: string;
  slug: string;
  image: boolean;
  focus: boolean;
};

function isNavigationClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented && event.button === 0
    && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function readReturn(): ArticleReturn | null {
  const stored = window.sessionStorage.getItem(returnKey);
  return stored ? JSON.parse(stored) : null;
}

export function ArticleCardLink({ slug, returnTo, children, className, ariaLabel }: {
  slug: string;
  returnTo: string;
  children: ReactNode;
  className: "article-list-card__title" | "article-list-card__image";
  ariaLabel?: string;
}) {
  function rememberReturn(event: MouseEvent<HTMLAnchorElement>) {
    if (!isNavigationClick(event)) return;

    try {
      const { pathname, search } = window.location;
      const state: ArticleReturn = {
        href: returnTo,
        source: pathname + search,
        slug,
        image: className === "article-list-card__image",
        focus: event.detail === 0,
      };
      window.sessionStorage.setItem(returnKey, JSON.stringify(state));
    } catch {
      // 无法使用会话存储时仍允许正常打开文章。
    }
  }

  const href = `/articles/${slug}?returnTo=${encodeURIComponent(returnTo)}`;
  return (
    <Link className={className} href={href} data-article-slug={slug} aria-label={ariaLabel} onClick={rememberReturn}>
      {children}
    </Link>
  );
}

export function ArticleDetailListLink({ href, className, children, restore = false }: {
  href: string;
  className?: string;
  children: ReactNode;
  restore?: boolean;
}) {
  function prepareReturn(event: MouseEvent<HTMLAnchorElement>) {
    if (!isNavigationClick(event)) return;

    try {
      if (!restore) {
        window.sessionStorage.removeItem(returnKey);
      } else if (event.detail === 0) {
        const state = readReturn();
        if (state?.href === href) {
          window.sessionStorage.setItem(returnKey, JSON.stringify({ ...state, focus: true }));
        }
      }
    } catch {
      // 地址仍保留列表条件和已加载范围。
    }
  }

  return <Link href={href} className={className} onClick={prepareReturn}>{children}</Link>;
}

export function ArticleListReturn({ articleSlugs, returnTo }: { articleSlugs: string[]; returnTo: string }) {
  const router = useRouter();
  const beforeRefresh = useRef<{ articleSlugs: string[]; state: ArticleReturn } | null>(null);

  useEffect(() => {
    function refreshForReturn() {
      try {
        const state = readReturn();
        if (!state) return;
        window.sessionStorage.removeItem(returnKey);
        const { pathname, search } = window.location;
        if (state.href !== returnTo && state.source !== pathname + search) return;
        beforeRefresh.current = { articleSlugs, state };
        router.refresh();
      } catch {
        // 无法读取会话存储时使用浏览器的默认导航行为。
      }
    }

    refreshForReturn();
    window.addEventListener("pageshow", refreshForReturn);
    return () => window.removeEventListener("pageshow", refreshForReturn);
  }, [articleSlugs, returnTo, router]);

  useEffect(() => {
    const pending = beforeRefresh.current;
    if (!pending || pending.articleSlugs === articleSlugs) return;
    beforeRefresh.current = null;

    // 刷新后以当前的发布状态定位，条目已撤下时回到列表页顶部。
    const { slug, image, focus } = pending.state;
    const linkClass = image ? "article-list-card__image" : "article-list-card__title";
    const selector = `.${linkClass}[data-article-slug="${CSS.escape(slug)}"]`;
    const target = [...document.querySelectorAll<HTMLElement>(selector)]
      .find((element) => element.getClientRects().length > 0);
    if (target) {
      if (focus) target.focus({ preventScroll: true });
      else if (document.activeElement === target) target.blur();
      target.scrollIntoView({ block: "center", behavior: "instant" });
    } else {
      if (focus) document.querySelector<HTMLElement>(".articles-index__hero h1")?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
  }, [articleSlugs]);

  return null;
}
