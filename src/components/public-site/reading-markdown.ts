import { createElement, Fragment, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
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
  sourceOffset: number;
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

function parseMarkdownTree(markdown: string): MarkdownNode {
  return unified().use(remarkParse).use(remarkGfm).parse(markdown) as unknown as MarkdownNode;
}

function collectHeadingsFromTree(tree: MarkdownNode): ReadingHeading[] {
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
      headings.push({
        depth: node.depth === 1 ? 2 : node.depth,
        text,
        id,
        sourceOffset: node.position?.start?.offset ?? -1,
      });
    }
    node.children?.forEach(visit);
  }

  visit(tree);
  return headings;
}

/** 仅在模块内部维护灯箱图片与 Markdown AST 偏移量的映射，避免将实现细节泄漏到 ReadingLightboxImage。 */
const lightboxImageOffsets = new WeakMap<ReadingLightboxImage, number>();

function collectLightboxImagesFromTree(
  tree: MarkdownNode,
  mediaBaseUrl?: string,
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
        lightboxImageOffsets.set(image, node.position?.start?.offset ?? -1);
        images.push(image);
      }
    }
    node.children?.forEach((child) => visit(child, nextInsideLink));
  }

  visit(tree, false);
  return images;
}

/** 按正文显示层级提取标题并生成去重后的稳定锚点 ID。 */
export function extractReadingHeadings(markdown: string): ReadingHeading[] {
  return collectHeadingsFromTree(parseMarkdownTree(markdown));
}

/** 判断标题列表是否达到显示目录的门槛（至少包含两个 h2）。 */
export function shouldShowReadingContents(headings: readonly ReadingHeading[]): boolean {
  return headings.filter(({ depth }) => depth === 2).length >= MIN_TOC_H2_COUNT;
}

/** 一次性解析 AST 并准备阅读正文所需的目录标题、目录展示标记与可放大图片列表。 */
export function prepareReadingDocument(
  markdown: string,
  mediaBaseUrl?: string,
): {
  headings: ReadingHeading[];
  showContents: boolean;
  images: ReadingLightboxImage[];
} {
  const tree = parseMarkdownTree(markdown);
  const headings = collectHeadingsFromTree(tree);
  const images = collectLightboxImagesFromTree(tree, mediaBaseUrl);
  return {
    headings,
    showContents: shouldShowReadingContents(headings),
    images,
  };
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

/** 从正文 Markdown 提取所有合法且未被链接包裹的图片列表（供灯箱按顺序浏览与定位）。 */
export function extractReadingImages(
  markdown: string,
  mediaBaseUrl?: string,
): ReadingLightboxImage[] {
  return collectLightboxImagesFromTree(parseMarkdownTree(markdown), mediaBaseUrl);
}

function formatImageZoomLabel(labels: ReadingUiLabels, alt: string): string {
  const trimmedAlt = alt.trim();
  if (!trimmedAlt) return labels.imageZoom;
  return labels.imageZoomWithAltTemplate.replace("{alt}", trimmedAlt);
}

function resolveHeadingId(
  headings: readonly ReadingHeading[],
  node?: MarkdownPositionedNode,
): string | undefined {
  const offset = node?.position?.start?.offset;
  if (offset === undefined) return undefined;
  return headings.find((item) => item.sourceOffset === offset)?.id;
}

function resolveImageIndex(
  images: readonly ReadingLightboxImage[],
  src: string,
  node?: MarkdownPositionedNode,
): number {
  const offset = node?.position?.start?.offset;
  if (offset !== undefined && images.some((item) => lightboxImageOffsets.has(item))) {
    // 具备精确 AST 偏移量时严格按偏移匹配，避免将链接包裹的图片误匹配到同 URL 的独立图片。
    return images.findIndex((item) => lightboxImageOffsets.get(item) === offset);
  }
  return images.findIndex((item) => item.src === src);
}

export type ReadingMarkdownProps = {
  markdown: string;
  variant: ReadingMarkdownVariant;
  codeScrollLabel?: string;
  /** 可选：由调用方通过 next-intl 按界面语言提供的交互控件文案。 */
  uiLabels?: Partial<ReadingUiLabels>;
  /** 可选：由 ReadingFrame 预先提取的标题列表，避免同一文档重复解析。 */
  headings?: readonly ReadingHeading[];
  /** 可选：由 ReadingFrame 预先提取的灯箱图片列表，避免同一文档重复解析。 */
  images?: readonly ReadingLightboxImage[];
  /** 可选：显式传入媒体域名（如后台预览），未传时走环境变量配置。 */
  mediaBaseUrl?: string;
  /** 可选：是否启用正文图片点击放大灯箱（仅公开详情页开启，后台预览默认关闭）。 */
  enableImageLightbox?: boolean;
};

/** 统一的阅读正文渲染组件：内聚标题锚点、h1 降级、链接消毒、代码块复制与无障碍、媒体解析、灯箱与表格滚动容器。 */
export function ReadingMarkdown({
  markdown,
  variant,
  codeScrollLabel,
  uiLabels,
  headings,
  images,
  mediaBaseUrl,
  enableImageLightbox = false,
}: ReadingMarkdownProps) {
  const needHeadings = headings === undefined;
  const needImages = enableImageLightbox && images === undefined;
  const sharedTree = needHeadings || needImages ? parseMarkdownTree(markdown) : null;

  const resolvedHeadings = headings ?? collectHeadingsFromTree(sharedTree!);
  const lightboxImages = enableImageLightbox
    ? (images ?? collectLightboxImagesFromTree(sharedTree!, mediaBaseUrl))
    : [];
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
        { id: resolveHeadingId(resolvedHeadings, node), tabIndex: -1 },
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
      if (enableImageLightbox && lightboxImages.length > 0) {
        const index = resolveImageIndex(
          lightboxImages,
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

  const rendered = createElement(
    "div",
    { className: classes.wrapper },
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], components }, markdown),
  );

  if (enableImageLightbox && lightboxImages.length > 0) {
    return createElement(
      ReadingImageLightboxProvider,
      { images: lightboxImages, labels: lightboxLabels },
      rendered,
    );
  }

  return rendered;
}
