"use client";

import { useLenis } from "lenis/react";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Lightbox from "yet-another-react-lightbox";
import Captions from "yet-another-react-lightbox/plugins/captions";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import "yet-another-react-lightbox/plugins/captions.css";
import "./reading-markdown.scss";

/** 正文灯箱图片项（与 Markdown AST 位置一一对应）。 */
export type ReadingLightboxImage = {
  src: string;
  alt: string;
  sourceOffset: number;
};

type ReadingLightboxContextValue = {
  openAt(index: number): void;
};

const ReadingLightboxContext = createContext<ReadingLightboxContextValue | null>(null);

/** 按正文语言与图片替代文本生成放大触发按钮的无障碍标签。 */
export function getImageZoomLabel(lang: string, alt: string): string {
  const trimmedAlt = alt.trim();
  if (lang.toLowerCase().startsWith("zh")) {
    return trimmedAlt ? `放大查看图片：${trimmedAlt}` : "放大查看图片";
  }
  return trimmedAlt ? `Zoom image: ${trimmedAlt}` : "Zoom image";
}

function getLightboxLabels(lang: string) {
  if (lang.toLowerCase().startsWith("zh")) {
    return {
      Close: "关闭预览",
      Previous: "上一张",
      Next: "下一张",
      "Zoom in": "放大",
      "Zoom out": "缩小",
    };
  }
  return {
    Close: "Close preview",
    Previous: "Previous",
    Next: "Next",
    "Zoom in": "Zoom in",
    "Zoom out": "Zoom out",
  };
}

export function ReadingImageLightboxProvider({
  images,
  lang = "zh",
  children,
}: {
  images: readonly ReadingLightboxImage[];
  lang?: string;
  children?: ReactNode;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const lenis = useLenis();

  useEffect(() => {
    if (openIndex === null) return;
    lenis?.stop();
    return () => {
      lenis?.start();
    };
  }, [openIndex, lenis]);

  const contextValue = useMemo<ReadingLightboxContextValue>(
    () => ({
      openAt(index: number) {
        if (index < 0 || index >= images.length) return;
        setOpenIndex(index);
      },
    }),
    [images.length],
  );

  const slides = useMemo(
    () =>
      images.map(({ src, alt }) => ({
        src,
        alt,
        description: alt.trim() || undefined,
      })),
    [images],
  );

  const isSingleImage = images.length <= 1;

  return (
    <ReadingLightboxContext.Provider value={contextValue}>
      {children}
      {openIndex !== null && slides.length > 0 && (
        <div data-lenis-prevent="">
          <Lightbox
            open
            index={openIndex}
            close={() => setOpenIndex(null)}
            slides={slides}
            plugins={[Zoom, Captions]}
            labels={getLightboxLabels(lang)}
            controller={{ closeOnBackdropClick: true }}
            carousel={{ finite: isSingleImage }}
            zoom={{ maxZoomPixelRatio: 4, scrollToZoom: true }}
            captions={{ descriptionTextAlign: "center" }}
            render={
              isSingleImage
                ? {
                    buttonPrev: () => null,
                    buttonNext: () => null,
                  }
                : undefined
            }
          />
        </div>
      )}
    </ReadingLightboxContext.Provider>
  );
}

export function ReadingImageTrigger({
  src,
  alt,
  index,
  lang = "zh",
}: {
  src: string;
  alt: string;
  index: number;
  lang?: string;
}) {
  const lightbox = useContext(ReadingLightboxContext);
  const zoomLabel = getImageZoomLabel(lang, alt);

  if (!lightbox || index < 0) {
    // eslint-disable-next-line @next/next/no-img-element -- Markdown 正文图片尺寸动态且来源多样，沿用原生 img
    return <img src={src} alt={alt} loading="lazy" />;
  }

  return (
    <button
      type="button"
      className="reading-image-trigger"
      onClick={() => lightbox.openAt(index)}
      aria-label={zoomLabel}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- Markdown 正文图片尺寸动态且来源多样，沿用原生 img */}
      <img src={src} alt={alt} loading="lazy" />
    </button>
  );
}
