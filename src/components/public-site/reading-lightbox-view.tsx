"use client";

import { useLenis } from "lenis/react";
import { useEffect } from "react";
import Lightbox from "yet-another-react-lightbox";
import Captions from "yet-another-react-lightbox/plugins/captions";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import "yet-another-react-lightbox/plugins/captions.css";
import type { ReadingLightboxLabels } from "./reading-image-lightbox";

function toYarlLabels(labels: ReadingLightboxLabels) {
  return {
    Close: labels.close,
    Previous: labels.previous,
    Next: labels.next,
    "Zoom in": labels.zoomIn,
    "Zoom out": labels.zoomOut,
  };
}

type Slide = { src: string; alt: string; description?: string };

/** 灯箱本体，仅在用户打开图片时按需加载。 */
export default function ReadingLightboxView({
  index,
  slides,
  labels,
  onClose,
}: {
  index: number;
  slides: Slide[];
  labels: ReadingLightboxLabels;
  onClose(): void;
}) {
  const lenis = useLenis();
  const isSingleImage = slides.length <= 1;

  useEffect(() => {
    lenis?.stop();
    return () => {
      lenis?.start();
    };
  }, [lenis]);

  return (
    <div data-lenis-prevent="">
      <Lightbox
        open
        index={index}
        close={onClose}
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
  );
}
