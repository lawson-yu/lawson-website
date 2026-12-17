import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  prepareReadingDocument,
  ReadingMarkdown,
  resolveMarkdownImageSrc,
  sanitizeMarkdownHref,
  type ReadingMarkdownProps,
} from "@/components/public-site/reading-markdown";

function renderMarkdown(props: ReadingMarkdownProps) {
  return renderToStaticMarkup(createElement(ReadingMarkdown, props));
}

describe("Markdown 阅读处理与安全渲染", () => {
  test("目录按显示层级收集标题并遵循二级标题数量门槛", () => {
    const singleSection = prepareReadingDocument([
      "## 唯一章节",
      "### 子章节一",
      "### 子章节二",
      "#### 四级标题不进目录",
    ].join("\n\n"));

    expect(singleSection.showContents).toBe(false);
    expect(
      singleSection.headings.map(({ depth, text, id }) => ({ depth, text, id })),
    ).toEqual([
      { depth: 2, text: "唯一章节", id: "唯一章节" },
      { depth: 3, text: "子章节一", id: "子章节一" },
      { depth: 3, text: "子章节二", id: "子章节二" },
    ]);

    const multiSection = prepareReadingDocument([
      "# 第一节",
      "### 细节",
      "## 第二节",
    ].join("\n\n"));

    expect(multiSection.showContents).toBe(true);
    expect(multiSection.headings).toHaveLength(3);
    expect(multiSection.headings[0]).toMatchObject({ depth: 2, text: "第一节", id: "第一节" });
    expect(renderMarkdown({ markdown: "# 第一节\n\n## 第二节", variant: "article" })).toContain('<h2 id="第一节" tabindex="-1">第一节</h2>');
  });

  test("重复标题与特殊字符标题生成稳定锚点并与正文渲染一致", () => {
    const markdown = [
      "## Intro",
      "### Café & Résumé!",
      "## Intro",
      "### `API` 接入指南",
      "## !!!",
      "### Intro",
    ].join("\n\n");

    const { headings, showContents } = prepareReadingDocument(markdown);
    expect(showContents).toBe(true);
    expect(
      headings.map(({ depth, text, id }) => ({ depth, text, id })),
    ).toEqual([
      { depth: 2, text: "Intro", id: "intro" },
      { depth: 3, text: "Café & Résumé!", id: "cafe-resume" },
      { depth: 2, text: "Intro", id: "intro-1" },
      { depth: 3, text: "API 接入指南", id: "api-接入指南" },
      { depth: 2, text: "!!!", id: "section" },
      { depth: 3, text: "Intro", id: "intro-2" },
    ]);

    const html = renderMarkdown({ markdown, variant: "article" });
    expect(html).toMatch(/<h2 id="intro" tabindex="-1">Intro<\/h2>/);
    expect(html).toMatch(/<h3 id="cafe-resume" tabindex="-1">Café &amp; Résumé!<\/h3>/);
    expect(html).toMatch(/<h2 id="intro-1" tabindex="-1">Intro<\/h2>/);
    expect(html).toMatch(/<h3 id="api-接入指南" tabindex="-1"><code>API<\/code> 接入指南<\/h3>/);
    expect(html).toMatch(/<h2 id="section" tabindex="-1">!!!<\/h2>/);
    expect(html).toMatch(/<h3 id="intro-2" tabindex="-1">Intro<\/h3>/);
  });

  test("单次准备同时返回目录数据与正文，并隐藏 AST 偏移身份", () => {
    const document = prepareReadingDocument("## Intro\n\n## Intro", {
      variant: "article",
    });

    expect(document.headings).toEqual([
      { depth: 2, text: "Intro", id: "intro" },
      { depth: 2, text: "Intro", id: "intro-1" },
    ]);
    expect(document.showContents).toBe(true);
    expect(renderToStaticMarkup(document.body)).toContain(
      '<h2 id="intro-1" tabindex="-1">Intro</h2>',
    );
  });

  test("链接协议消毒拦截恶意协议并在文章与作品模式一致生效", () => {
    expect(sanitizeMarkdownHref("https://example.com/docs")).toBe("https://example.com/docs");
    expect(sanitizeMarkdownHref("http://example.com")).toBe("http://example.com");
    expect(sanitizeMarkdownHref("mailto:lawson@example.com")).toBe("mailto:lawson@example.com");
    expect(sanitizeMarkdownHref("/articles/demo")).toBe("/articles/demo");
    expect(sanitizeMarkdownHref("#section-1")).toBe("#section-1");

    for (const unsafe of [
      "",
      "   ",
      "javascript:alert(1)",
      "  JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "ftp://example.com/file",
      "//evil.example.com/phish",
    ]) {
      expect(sanitizeMarkdownHref(unsafe), `应拦截不安全链接: ${unsafe}`).toBeNull();
    }

    const markdown = [
      "[官网](https://example.com)",
      "[站内](/articles)",
      "[锚点](#intro)",
      "[脚本](javascript:alert(1))",
      "[数据协议](data:text/html,boom)",
      "[协议相对](//evil.example.com)",
    ].join(" ");

    for (const variant of ["article", "project"] as const) {
      const html = renderMarkdown({ markdown, variant });
      expect(html).toMatch(/<a href="https:\/\/example\.com">官网<\/a>/);
      expect(html).toMatch(/<a href="\/articles">站内<\/a>/);
      expect(html).toMatch(/<a href="#intro">锚点<\/a>/);
      expect(html).not.toMatch(/javascript:/i);
      expect(html).not.toMatch(/data:text\/html/i);
      expect(html).not.toMatch(/evil\.example\.com/);
      expect(html).toMatch(/脚本 数据协议 协议相对/);
    }
  });

  test("正文内一级标题统一降级为 h2 且代码块具备键盘无障碍属性", () => {
    const markdown = [
      "# 正文内一级标题",
      "## 正文二级标题",
      "```ts\nconst answer = 42;\n```",
    ].join("\n\n");

    const articleZhHtml = renderMarkdown({ markdown, variant: "article" });
    expect(articleZhHtml).not.toMatch(/<h1[\s>]/);
    expect(articleZhHtml).toMatch(/<h2 id="正文内一级标题" tabindex="-1">正文内一级标题<\/h2>/);
    expect(articleZhHtml).toMatch(/<h2 id="正文二级标题" tabindex="-1">正文二级标题<\/h2>/);
    expect(articleZhHtml).toMatch(/<pre tabindex="0" aria-label="代码，可横向滚动">/);

    const articleEnHtml = renderMarkdown({
      markdown,
      variant: "article",
      uiLabels: { codeScrollLabel: "Code; scroll horizontally" },
    });
    expect(articleEnHtml).toMatch(/<pre tabindex="0" aria-label="Code; scroll horizontally">/);

    const projectHtml = renderMarkdown({
      markdown,
      variant: "project",
      codeScrollLabel: "自定义代码滚动提示",
    });
    expect(projectHtml).not.toMatch(/<h1[\s>]/);
    expect(projectHtml).toMatch(/<h2 id="正文内一级标题" tabindex="-1">正文内一级标题<\/h2>/);
    expect(projectHtml).toMatch(/<pre tabindex="0" aria-label="自定义代码滚动提示">/);
  });

  test("媒体图片路径解析安全且保留文章与作品容器及表格滚动契约", () => {
    expect(resolveMarkdownImageSrc("articles/2026/demo.webp")).toBe("/uploads/articles/2026/demo.webp");
    expect(resolveMarkdownImageSrc("/images/demo.png")).toBe("/images/demo.png");
    expect(resolveMarkdownImageSrc("https://cdn.example.com/pic.png")).toBe("https://cdn.example.com/pic.png");
    expect(resolveMarkdownImageSrc("../secret.png")).toBeNull();
    expect(resolveMarkdownImageSrc("javascript:alert(1)")).toBeNull();
    expect(resolveMarkdownImageSrc(new Blob(["x"]))).toBeNull();

    const markdown = [
      "![上传图](articles/2026/demo.webp)",
      "![静态图](/images/demo.png)",
      "![非法图](../secret.png)",
      "![脚本图](javascript:alert(1))",
      "",
      "| 列一 | 列二 |",
      "| --- | --- |",
      "| A | B |",
    ].join("\n");

    const articleHtml = renderMarkdown({ markdown, variant: "article" });
    expect(articleHtml).toMatch(/^<div class="typeset typeset-docs">/);
    expect(articleHtml).toMatch(/<img src="\/uploads\/articles\/2026\/demo\.webp" alt="上传图" loading="lazy"\/>/);
    expect(articleHtml).toMatch(/<img src="\/images\/demo\.png" alt="静态图" loading="lazy"\/>/);
    expect(articleHtml).not.toMatch(/secret\.png/);
    expect(articleHtml).not.toMatch(/alt="脚本图"/);
    expect(articleHtml).toMatch(/<div class="typeset-scroll" tabindex="0"><table>/);

    const projectHtml = renderMarkdown({ markdown, variant: "project" });
    expect(projectHtml).toMatch(/^<div class="project-markdown">/);
    expect(projectHtml).toMatch(/<div class="project-markdown__table" tabindex="0"><table>/);
  });

  test("代码块渲染统一顶部栏、语言标识与复制按钮，文案按界面语言 uiLabels 独立配置", () => {
    const markdown = [
      "```bash\ndocker version\n```",
      "```\nplain snippet\n```",
    ].join("\n\n");

    const zhHtml = renderMarkdown({ markdown, variant: "article" });
    expect(zhHtml).toContain('class="reading-code-block" data-not-typeset=""');
    expect(zhHtml).toContain('<span class="reading-code-block__lang">bash</span>');
    expect(zhHtml).toContain('<span class="reading-code-block__lang"></span>');
    expect(zhHtml).toContain('aria-label="复制"');

    const enHtml = renderMarkdown({
      markdown,
      variant: "project",
      uiLabels: { codeCopy: "Copy", codeCopied: "Copied" },
    });
    expect(enHtml).toContain('aria-label="Copy"');
  });

  test("图片灯箱提取合法且未被链接包裹的图片列表，避免产生非法 <a><button> 嵌套", () => {
    const markdown = [
      "![架构图](articles/2026/arch.webp)",
      "![非法图](../secret.png)",
      "[![构建徽章](/images/badge.png)](https://example.com/ci)",
      "![流程图](/images/flow.png)",
    ].join("\n\n");

    const images = prepareReadingDocument(markdown, {
      variant: "article",
      enableImageLightbox: true,
    }).images;
    expect(images).toEqual([
      { src: "/uploads/articles/2026/arch.webp", alt: "架构图" },
      { src: "/images/flow.png", alt: "流程图" },
    ]);

    const disabledHtml = renderMarkdown({ markdown, variant: "article" });
    expect(disabledHtml).not.toContain("reading-image-trigger");

    const enabledHtml = renderMarkdown({
      markdown,
      variant: "article",
      enableImageLightbox: true,
      uiLabels: {
        imageZoom: "Zoom image",
        imageZoomWithAltTemplate: "Zoom image: {alt}",
      },
    });
    expect(enabledHtml).toContain('class="reading-image-trigger"');
    expect(enabledHtml).toContain('aria-label="Zoom image: 架构图"');
    expect(enabledHtml).toContain('aria-label="Zoom image: 流程图"');
    // 链接包裹的图片必须保留原生 <img>，不得嵌套 <button>
    expect(enabledHtml).toContain(
      '<a href="https://example.com/ci"><img src="/images/badge.png" alt="构建徽章" loading="lazy"/></a>',
    );
    expect(enabledHtml).not.toMatch(/<a[^>]*><button/);

    // 同 URL 的链接图片与独立图片并存时，目录、正文和灯箱由同一次准备绑定。
    const sameUrlMarkdown = [
      "## Overview",
      "[![链接图](articles/2026/same.webp)](https://example.com/doc)",
      "![独立图](articles/2026/same.webp)",
    ].join("\n\n");
    const prepared = prepareReadingDocument(sameUrlMarkdown, {
      variant: "article",
      enableImageLightbox: true,
      mediaBaseUrl: "https://cdn.example.com",
    });
    expect(prepared.headings).toEqual([{ depth: 2, text: "Overview", id: "overview" }]);
    expect(prepared.images).toEqual([
      { src: "https://cdn.example.com/articles/2026/same.webp", alt: "独立图" },
    ]);
    const preparedHtml = renderToStaticMarkup(prepared.body);
    expect(preparedHtml).toContain(
      '<a href="https://example.com/doc"><img src="https://cdn.example.com/articles/2026/same.webp" alt="链接图" loading="lazy"/></a>',
    );
    expect(preparedHtml).toContain('aria-label="放大查看图片：独立图"');
    expect(preparedHtml).not.toMatch(/<a[^>]*><button/);
  });
});
