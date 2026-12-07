"use client";

import { ReactLenis, useLenis } from "lenis/react";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "@/i18n/navigation";
import {
  createBrowserNativeScrollHost,
  createNativeScrollController,
  createPageScrollController,
  shouldEnableSmoothScroll,
  type PageScrollController,
} from "./page-scroll-controller";

const browserNativeHost = createBrowserNativeScrollHost();
const fallbackScrollController = createNativeScrollController(browserNativeHost);
const PageScrollContext = createContext<PageScrollController | null>(null);

/**
 * 获取当前公开站点的统一页面滚动控制器。
 * 桌面精细指针且非减弱动态模式由 Lenis 适配器驱动，其余场景自动回退到原生滚动适配器。
 */
export function usePageScroll(): PageScrollController {
  return useContext(PageScrollContext) ?? fallbackScrollController;
}

function ScrollToTopOnNavigate() {
  const pathname = usePathname();
  const pageScroll = usePageScroll();
  const previousPathname = useRef(pathname);

  useLayoutEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;

    if (window.location.hash) return;

    pageScroll.resetToTop();
  }, [pathname, pageScroll]);

  return null;
}

function LenisScrollBridge({ children }: { children: ReactNode }) {
  const lenis = useLenis();
  const controller = useMemo(
    () => createPageScrollController({ lenis, nativeHost: browserNativeHost }),
    [lenis],
  );

  return (
    <PageScrollContext.Provider value={controller}>
      {children}
    </PageScrollContext.Provider>
  );
}

export function DesktopSmoothScroll({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px) and (hover: hover) and (pointer: fine)");
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    const update = () => {
      setEnabled(
        shouldEnableSmoothScroll({
          desktopFinePointer: desktop.matches,
          noReducedMotion: motion.matches,
        }),
      );
    };

    update();
    desktop.addEventListener("change", update);
    motion.addEventListener("change", update);
    return () => {
      desktop.removeEventListener("change", update);
      motion.removeEventListener("change", update);
    };
  }, []);

  if (!enabled) {
    return (
      <PageScrollContext.Provider value={fallbackScrollController}>
        <ScrollToTopOnNavigate />
        {children}
      </PageScrollContext.Provider>
    );
  }

  return (
    <ReactLenis root options={{ lerp: 0.1, smoothWheel: true }}>
      <LenisScrollBridge>
        <ScrollToTopOnNavigate />
        {children}
      </LenisScrollBridge>
    </ReactLenis>
  );
}
