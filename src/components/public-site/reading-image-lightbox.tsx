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

/** 灯箱控件的界面文案（由调用方通过 next-intl 按界面语言提供）。 */
export type ReadingLightboxLabels = {
  close: string;
  previous: string;
  next: string;
  zoomIn: string;
  zoomOut: string;
};

const DEFAULT_LIGHTBOX_LABELS: ReadingLightboxLabels = {
  close: "关闭预览",
  previous: "上一张",
  next: "下一张",
  zoomIn: "放大",
  zoomOut: "缩小",
};

function toYarlLabels(labels: ReadingLightboxLabels) {
  return {
    Close: labels.close,
    Previous: labels.previous,
    Next: labels.next,
    "Zoom in": labels.zoomIn,
    "Zoom out": labels.zoomOut,
  };
}

export function ReadingImageLightboxProvider({
  images,
  labels = DEFAULT_LIGHTBOX_LABELS,
  children,
}: {
  images: readonly ReadingLightboxImage[];
  labels?: ReadingLightboxLabels;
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
            labels={toYarlLabels(labels)}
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
  zoomLabel,
}: {
  src: string;
  alt: string;
  index: number;
  zoomLabel: string;
}) {
  const lightbox = useContext(ReadingLightboxContext);

  if (!lightbox || index < 0) {
    return <img src={src} alt={alt} loading="lazy" />;
  }

  return (
    <button
      type="button"
      className="reading-image-trigger"
      onClick={() => lightbox.openAt(index)}
      aria-label={zoomLabel}
    >
      <img src={src} alt={alt} loading="lazy" />
    </button>
  );
}
