"use client";

import dynamic from "next/dynamic";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import "./reading-markdown.scss";

const ReadingLightboxView = dynamic(() => import("./reading-lightbox-view"), { ssr: false });

/** 正文灯箱图片项。 */
export type ReadingLightboxImage = {
  src: string;
  alt: string;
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

export function ReadingImageLightboxProvider({
  images,
  labels,
  children,
}: {
  images: readonly ReadingLightboxImage[];
  labels: ReadingLightboxLabels;
  children?: ReactNode;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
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

  return (
    <ReadingLightboxContext.Provider value={contextValue}>
      {children}
      {openIndex !== null && slides.length > 0 && (
        <ReadingLightboxView index={openIndex} slides={slides} labels={labels} onClose={() => setOpenIndex(null)} />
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
