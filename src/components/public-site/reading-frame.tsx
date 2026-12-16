import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { PublicCloud } from "./public-cloud";
import { ReadingContents } from "./reading-contents";
import {
  prepareReadingDocument,
  ReadingMarkdown,
  type ReadingHeading,
  type ReadingMarkdownVariant,
  type ReadingUiLabels,
} from "./reading-markdown";

export type { ReadingHeading, ReadingMarkdownVariant };

const BODY_CLASS_BY_VARIANT: Record<ReadingMarkdownVariant, string | undefined> = {
  article: "article-reading__body",
  project: undefined,
};

export function ReadingFrame({
  variant,
  lang,
  heading,
  cover,
  lede,
  markdown,
  contentsLabel,
  contentsKey,
  codeScrollLabel,
  footer,
  personScale = 1.0625,
}: {
  variant: ReadingMarkdownVariant;
  lang: string;
  heading: ReactNode;
  cover?: ReactNode;
  lede?: string;
  markdown: string;
  contentsLabel: string;
  contentsKey: string;
  codeScrollLabel?: string;
  footer?: ReactNode;
  personScale?: number;
}) {
  const tReading = useTranslations("Reading");
  const { headings, showContents, images } = prepareReadingDocument(markdown);
  const bodyClassName = BODY_CLASS_BY_VARIANT[variant];
  const uiLabels: ReadingUiLabels = {
    codeCopy: tReading("codeCopy"),
    codeCopied: tReading("codeCopied"),
    codeScrollLabel: tReading("codeScrollLabel"),
    imageZoom: tReading("imageZoom"),
    imageZoomWithAltTemplate: tReading("imageZoomWithAlt", { alt: "{alt}" }),
    lightboxClose: tReading("lightboxClose"),
    lightboxPrevious: tReading("lightboxPrevious"),
    lightboxNext: tReading("lightboxNext"),
    lightboxZoomIn: tReading("lightboxZoomIn"),
    lightboxZoomOut: tReading("lightboxZoomOut"),
  };

  return (
    <main className="content-reading">
      <article lang={lang}>
        <header className="content-reading__hero">
          <div className="content-reading__art">
            <PublicCloud variant="B" personScale={personScale} />
          </div>
          <div className="content-reading__opening">
            <div className="content-reading__title">{heading}</div>
            {cover && <figure className="content-reading__cover">{cover}</figure>}
          </div>
        </header>
        <div className="content-reading__layout" data-toc={showContents ? "" : undefined}>
          {showContents && (
            <ReadingContents headings={headings} label={contentsLabel} detailsKey={contentsKey} />
          )}
          <div className={`content-reading__body${bodyClassName ? ` ${bodyClassName}` : ""}`}>
            {lede !== undefined && <p className="content-reading__lede">{lede}</p>}
            <ReadingMarkdown
              markdown={markdown}
              variant={variant}
              codeScrollLabel={codeScrollLabel}
              uiLabels={uiLabels}
              headings={headings}
              images={images}
              enableImageLightbox
            />
            {footer && <footer className="content-reading__end">{footer}</footer>}
          </div>
        </div>
      </article>
    </main>
  );
}
