import { createElement, Fragment, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Pluggable } from "unified";
import { resolveMediaUrl } from "@/lib/media-url";
import { ReadingCodeBlock, type ReadingCodeCopyLabels } from "./reading-code-block";
import {
  ReadingImageLightboxProvider,
  ReadingImageTrigger,
  type ReadingLightboxImage,
  type ReadingLightboxLabels,
} from "./reading-image-lightbox";

/** 阅读页交互控件的界面文案（通过 next-intl 按界面语言提供，不跟随正文语言）。 */
export type ReadingUiLabels = {
  codeCopy: string;
  codeCopied: string;
  codeScrollLabel: string;
  imageZoom: string;
  imageZoomWithAltTemplate: string;
  lightboxClose: string;
  lightboxPrevious: string;
  lightboxNext: string;
  lightboxZoomIn: string;
  lightboxZoomOut: string;
};

const DEFAULT_READING_UI_LABELS: ReadingUiLabels = {
  codeCopy: "复制",
  codeCopied: "已复制",
  codeScrollLabel: "代码，可横向滚动",
  imageZoom: "放大查看图片",
  imageZoomWithAltTemplate: "放大查看图片：{alt}",
  lightboxClose: "关闭预览",
  lightboxPrevious: "上一张",
  lightboxNext: "下一张",
  lightboxZoomIn: "放大",
  lightboxZoomOut: "缩小",
};

/** 从 next-intl 的 Reading 命名空间映射阅读页交互文案（供公开阅读页与后台预览共用）。 */
export function useReadingUiLabels(): ReadingUiLabels {
  const tReading = useTranslations("Reading");
  return {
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
}

/** 阅读正文目录项与锚点绑定结构（文章与作品统一使用）。 */
export type ReadingHeading = {
  depth: 2 | 3;
  text: string;
  id: string;
};

/** 公开详情页正文排版变体，用于保留既有样式与选择器契约。 */
export type ReadingMarkdownVariant = "article" | "project";

/** 显示侧边/移动端目录所需的最小二级标题数量。 */
export const MIN_TOC_H2_COUNT = 2;

type MarkdownNode = {
  type: string;
  value?: string;
  alt?: string;
  url?: string;
  depth?: number;
  children?: MarkdownNode[];
  position?: { start?: { offset?: number } };
};

type MarkdownPositionedNode = {
  position?: { start?: { offset?: number } };
};

const VARIANT_CLASSES: Record<ReadingMarkdownVariant, { wrapper: string; tableWrapper: string }> = {
  article: {
    wrapper: "typeset typeset-docs",
    tableWrapper: "typeset-scroll",
  },
  project: {
    wrapper: "project-markdown",
    tableWrapper: "project-markdown__table",
  },
};

function headingText(node: MarkdownNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (node.type === "image") return node.alt ?? "";
  if (node.type === "break") return " ";
  return node.children?.map(headingText).join("") ?? "";
}

function slugBase(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/-+/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "") || "section"
  );
}

function collectHeadingsFromTree(
  tree: MarkdownNode,
  headingIdsByOffset?: Map<number, string>,
): ReadingHeading[] {
  const headings: ReadingHeading[] = [];
  const usedIds = new Set<string>();

  function visit(node: MarkdownNode) {
    if (node.type === "heading" && (node.depth === 1 || node.depth === 2 || node.depth === 3)) {
      const text = headingText(node).trim();
      const base = slugBase(text);
      let id = base;
      let suffix = 0;
      while (usedIds.has(id)) id = `${base}-${++suffix}`;
      usedIds.add(id);
      const offset = node.position?.start?.offset;
      if (offset !== undefined) headingIdsByOffset?.set(offset, id);
      headings.push({
        depth: node.depth === 1 ? 2 : node.depth,
        text,
        id,
      });
    }
    node.children?.forEach(visit);
  }

  visit(tree);
  return headings;
}

function collectLightboxImagesFromTree(
  tree: MarkdownNode,
  mediaBaseUrl?: string,
  imageIndicesByOffset?: Map<number, number>,
): ReadingLightboxImage[] {
  const images: ReadingLightboxImage[] = [];

  function visit(node: MarkdownNode, insideLink: boolean) {
    const nextInsideLink =
      insideLink || node.type === "link" || node.type === "linkReference";
    if (node.type === "image" && !nextInsideLink) {
      const src = resolveMarkdownImageSrc(node.url, mediaBaseUrl);
      if (src) {
        const image: ReadingLightboxImage = {
          src,
          alt: node.alt ?? "",
        };
        const offset = node.position?.start?.offset;
        if (offset !== undefined) imageIndicesByOffset?.set(offset, images.length);
        images.push(image);
      }
    }
    node.children?.forEach((child) => visit(child, nextInsideLink));
  }

  visit(tree, false);
  return images;
}

/** 判断标题列表是否达到显示目录的门槛（至少包含两个 h2）。 */
export function shouldShowReadingContents(headings: readonly ReadingHeading[]): boolean {
  return headings.filter(({ depth }) => depth === 2).length >= MIN_TOC_H2_COUNT;
}

/** 仅允许安全链接协议（http/https/mailto、站内绝对路径与页内锚点），拒绝协议相对地址与危险协议。 */
export function sanitizeMarkdownHref(value: string | undefined): string | null {
  const href = (value ?? "").trim();
  if (!href || href.startsWith("//")) return null;
  if (/^(https?:|mailto:|\/|#)/i.test(href)) return href;
  return null;
}

/** 将 Markdown 图片地址解析为安全的公开媒体 URL；非字符串或非法路径返回 null。 */
export function resolveMarkdownImageSrc(
  src: string | Blob | undefined,
  mediaBaseUrl?: string,
): string | null {
  if (typeof src !== "string") return null;
  return mediaBaseUrl !== undefined ? resolveMediaUrl(src, { mediaBaseUrl }) : resolveMediaUrl(src);
}

function formatImageZoomLabel(labels: ReadingUiLabels, alt: string): string {
  const trimmedAlt = alt.trim();
  if (!trimmedAlt) return labels.imageZoom;
  return labels.imageZoomWithAltTemplate.replace("{alt}", trimmedAlt);
}

function resolveHeadingId(
  headingIdsByOffset: ReadonlyMap<number, string>,
  node?: MarkdownPositionedNode,
): string | undefined {
  const offset = node?.position?.start?.offset;
  if (offset === undefined) return undefined;
  return headingIdsByOffset.get(offset);
}

function resolveImageIndex(
  images: readonly ReadingLightboxImage[],
  imageIndicesByOffset: ReadonlyMap<number, number>,
  src: string,
  node?: MarkdownPositionedNode,
): number {
  const offset = node?.position?.start?.offset;
  if (offset !== undefined && imageIndicesByOffset.size > 0) {
    return imageIndicesByOffset.get(offset) ?? -1;
  }
  return images.findIndex((item) => item.src === src);
}

export type ReadingDocumentOptions = {
  variant: ReadingMarkdownVariant;
  codeScrollLabel?: string;
  uiLabels?: Partial<ReadingUiLabels>;
  mediaBaseUrl?: string;
  enableImageLightbox?: boolean;
};

export type PreparedReadingDocument = {
  variant: ReadingMarkdownVariant;
  headings: ReadingHeading[];
  showContents: boolean;
  images: ReadingLightboxImage[];
  body: ReactNode;
};

/** 一次准备 Markdown 正文、目录与灯箱索引，三者共用 ReactMarkdown 的同一棵 AST。 */
export function prepareReadingDocument(
  markdown: string,
  {
    variant = "article",
    codeScrollLabel,
    uiLabels,
    mediaBaseUrl,
    enableImageLightbox = false,
  }: Partial<ReadingDocumentOptions> = {},
): PreparedReadingDocument {
  let headings: ReadingHeading[] = [];
  let images: ReadingLightboxImage[] = [];
  const headingIdsByOffset = new Map<number, string>();
  const imageIndicesByOffset = new Map<number, number>();
  const collectDocumentMetadata: Pluggable = () => (tree) => {
    const metadataTree = tree as unknown as MarkdownNode;
    headings = collectHeadingsFromTree(metadataTree, headingIdsByOffset);
    images = enableImageLightbox
      ? collectLightboxImagesFromTree(metadataTree, mediaBaseUrl, imageIndicesByOffset)
      : [];
  };
  const mergedLabels: ReadingUiLabels = { ...DEFAULT_READING_UI_LABELS, ...uiLabels };
  const resolvedCodeScrollLabel = codeScrollLabel ?? mergedLabels.codeScrollLabel;
  const copyLabels: ReadingCodeCopyLabels = {
    copy: mergedLabels.codeCopy,
    copied: mergedLabels.codeCopied,
  };
  const lightboxLabels: ReadingLightboxLabels = {
    close: mergedLabels.lightboxClose,
    previous: mergedLabels.lightboxPrevious,
    next: mergedLabels.lightboxNext,
    zoomIn: mergedLabels.lightboxZoomIn,
    zoomOut: mergedLabels.lightboxZoomOut,
  };
  const classes = VARIANT_CLASSES[variant];

  function renderSectionHeading(Tag: "h2" | "h3") {
    return function SectionHeading({
      children,
      node,
    }: {
      children?: ReactNode;
      node?: MarkdownPositionedNode;
    }) {
      return createElement(
        Tag,
        { id: resolveHeadingId(headingIdsByOffset, node), tabIndex: -1 },
        children,
      );
    };
  }

  const components: Components = {
    h1: renderSectionHeading("h2"),
    h2: renderSectionHeading("h2"),
    h3: renderSectionHeading("h3"),
    a: ({ href, children }) => {
      const safe = sanitizeMarkdownHref(href);
      return safe
        ? createElement("a", { href: safe }, children)
        : createElement(Fragment, null, children);
    },
    pre: ({ children }) =>
      createElement(
        ReadingCodeBlock,
        { copyLabels, scrollLabel: resolvedCodeScrollLabel },
        children,
      ),
    img: ({ src, alt, node }) => {
      const imageSrc = resolveMarkdownImageSrc(src, mediaBaseUrl);
      if (!imageSrc) return null;
      const imageAlt = alt ?? "";
      if (enableImageLightbox && images.length > 0) {
        const index = resolveImageIndex(
          images,
          imageIndicesByOffset,
          imageSrc,
          node as MarkdownPositionedNode | undefined,
        );
        if (index >= 0) {
          return createElement(ReadingImageTrigger, {
            src: imageSrc,
            alt: imageAlt,
            index,
            zoomLabel: formatImageZoomLabel(mergedLabels, imageAlt),
          });
        }
      }
      return createElement("img", { src: imageSrc, alt: imageAlt, loading: "lazy" });
    },
    table: ({ children }) =>
      createElement(
        "div",
        { className: classes.tableWrapper, tabIndex: 0 },
        createElement("table", null, children),
      ),
  };

  // react-markdown v10 的默认导出是同步且无 Hooks 的 renderer；同步调用可先收集 AST 元数据，再返回同树渲染结果。
  const markdownBody = ReactMarkdown({
    children: markdown,
    remarkPlugins: [remarkGfm, collectDocumentMetadata],
    components,
  });
  const rendered = createElement("div", { className: classes.wrapper }, markdownBody);
  const body = enableImageLightbox && images.length > 0
    ? createElement(
        ReadingImageLightboxProvider,
        { images, labels: lightboxLabels },
        rendered,
      )
    : rendered;

  return {
    variant,
    headings,
    showContents: shouldShowReadingContents(headings),
    images,
    body,
  };
}

export type ReadingMarkdownProps =
  | ({ markdown: string } & ReadingDocumentOptions)
  | { preparedDocument: PreparedReadingDocument };

/** 统一的阅读正文渲染组件；后台预览直接传 Markdown，公开阅读页复用完整准备结果。 */
export function ReadingMarkdown(props: ReadingMarkdownProps) {
  if ("preparedDocument" in props) return props.preparedDocument.body;
  return prepareReadingDocument(props.markdown, props).body;
}
