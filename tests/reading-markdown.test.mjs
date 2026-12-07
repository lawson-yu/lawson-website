import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "./register-paths.mjs";

const {
  prepareReadingDocument,
  ReadingMarkdown,
  resolveMarkdownImageSrc,
  sanitizeMarkdownHref,
} = await import("../src/components/public-site/reading-markdown.ts");

function renderMarkdown(props) {
  return renderToStaticMarkup(createElement(ReadingMarkdown, props));
}

test("目录提取遵循 h2 >= 2 门槛并仅收集 h2/h3 标题", () => {
  const singleSection = prepareReadingDocument([
    "# 一级标题不进目录",
    "## 唯一章节",
    "### 子章节一",
    "### 子章节二",
    "#### 四级标题不进目录",
  ].join("\n\n"));

  assert.equal(singleSection.showContents, false);
  assert.deepEqual(
    singleSection.headings.map(({ depth, text, id }) => ({ depth, text, id })),
    [
      { depth: 2, text: "唯一章节", id: "唯一章节" },
      { depth: 3, text: "子章节一", id: "子章节一" },
      { depth: 3, text: "子章节二", id: "子章节二" },
    ],
  );

  const multiSection = prepareReadingDocument([
    "## 第一节",
    "### 细节",
    "## 第二节",
  ].join("\n\n"));

  assert.equal(multiSection.showContents, true);
  assert.equal(multiSection.headings.length, 3);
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
  assert.equal(showContents, true);
  assert.deepEqual(
    headings.map(({ depth, text, id }) => ({ depth, text, id })),
    [
      { depth: 2, text: "Intro", id: "intro" },
      { depth: 3, text: "Café & Résumé!", id: "cafe-resume" },
      { depth: 2, text: "Intro", id: "intro-1" },
      { depth: 3, text: "API 接入指南", id: "api-接入指南" },
      { depth: 2, text: "!!!", id: "section" },
      { depth: 3, text: "Intro", id: "intro-2" },
    ],
  );

  const html = renderMarkdown({ markdown, variant: "article", headings });
  assert.match(html, /<h2 id="intro" tabindex="-1">Intro<\/h2>/);
  assert.match(html, /<h3 id="cafe-resume" tabindex="-1">Café &amp; Résumé!<\/h3>/);
  assert.match(html, /<h2 id="intro-1" tabindex="-1">Intro<\/h2>/);
  assert.match(html, /<h3 id="api-接入指南" tabindex="-1"><code>API<\/code> 接入指南<\/h3>/);
  assert.match(html, /<h2 id="section" tabindex="-1">!!!<\/h2>/);
  assert.match(html, /<h3 id="intro-2" tabindex="-1">Intro<\/h3>/);
});

test("链接协议消毒拦截恶意协议并在文章与作品模式一致生效", () => {
  assert.equal(sanitizeMarkdownHref("https://example.com/docs"), "https://example.com/docs");
  assert.equal(sanitizeMarkdownHref("http://example.com"), "http://example.com");
  assert.equal(sanitizeMarkdownHref("mailto:lawson@example.com"), "mailto:lawson@example.com");
  assert.equal(sanitizeMarkdownHref("/articles/demo"), "/articles/demo");
  assert.equal(sanitizeMarkdownHref("#section-1"), "#section-1");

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
    assert.equal(sanitizeMarkdownHref(unsafe), null, `应拦截不安全链接: ${unsafe}`);
  }

  const markdown = [
    "[官网](https://example.com)",
    "[站内](/articles)",
    "[锚点](#intro)",
    "[脚本](javascript:alert(1))",
    "[数据协议](data:text/html,boom)",
    "[协议相对](//evil.example.com)",
  ].join(" ");

  for (const variant of ["article", "project"]) {
    const html = renderMarkdown({ markdown, variant });
    assert.match(html, /<a href="https:\/\/example\.com">官网<\/a>/);
    assert.match(html, /<a href="\/articles">站内<\/a>/);
    assert.match(html, /<a href="#intro">锚点<\/a>/);
    assert.doesNotMatch(html, /javascript:/i);
    assert.doesNotMatch(html, /data:text\/html/i);
    assert.doesNotMatch(html, /evil\.example\.com/);
    assert.match(html, /脚本 数据协议 协议相对/);
  }
});

test("正文内一级标题统一降级为 h2 且代码块具备键盘无障碍属性", () => {
  const markdown = [
    "# 正文内一级标题",
    "## 正文二级标题",
    "```ts\nconst answer = 42;\n```",
  ].join("\n\n");

  const articleZhHtml = renderMarkdown({ markdown, variant: "article", lang: "zh" });
  assert.doesNotMatch(articleZhHtml, /<h1[\s>]/);
  assert.match(articleZhHtml, /<h2>正文内一级标题<\/h2>/);
  assert.match(articleZhHtml, /<h2 id="正文二级标题" tabindex="-1">正文二级标题<\/h2>/);
  assert.match(articleZhHtml, /<pre tabindex="0" aria-label="代码，可横向滚动">/);

  const articleEnHtml = renderMarkdown({ markdown, variant: "article", lang: "en" });
  assert.match(articleEnHtml, /<pre tabindex="0" aria-label="Code; scroll horizontally">/);

  const projectHtml = renderMarkdown({
    markdown,
    variant: "project",
    lang: "zh",
    codeScrollLabel: "自定义代码滚动提示",
  });
  assert.doesNotMatch(projectHtml, /<h1[\s>]/);
  assert.match(projectHtml, /<h2>正文内一级标题<\/h2>/);
  assert.match(projectHtml, /<pre tabindex="0" aria-label="自定义代码滚动提示">/);
});

test("媒体图片路径解析安全且保留文章与作品容器及表格滚动契约", () => {
  assert.equal(resolveMarkdownImageSrc("articles/2026/demo.webp"), "/uploads/articles/2026/demo.webp");
  assert.equal(resolveMarkdownImageSrc("/images/demo.png"), "/images/demo.png");
  assert.equal(resolveMarkdownImageSrc("https://cdn.example.com/pic.png"), "https://cdn.example.com/pic.png");
  assert.equal(resolveMarkdownImageSrc("../secret.png"), null);
  assert.equal(resolveMarkdownImageSrc("javascript:alert(1)"), null);
  assert.equal(resolveMarkdownImageSrc(new Blob(["x"])), null);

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
  assert.match(articleHtml, /^<div class="typeset typeset-docs max-w-\[42em\]">/);
  assert.match(articleHtml, /<img src="\/uploads\/articles\/2026\/demo\.webp" alt="上传图" loading="lazy"\/>/);
  assert.match(articleHtml, /<img src="\/images\/demo\.png" alt="静态图" loading="lazy"\/>/);
  assert.doesNotMatch(articleHtml, /secret\.png/);
  assert.doesNotMatch(articleHtml, /alt="脚本图"/);
  assert.match(articleHtml, /<div class="typeset-scroll" tabindex="0"><table>/);

  const projectHtml = renderMarkdown({ markdown, variant: "project" });
  assert.match(projectHtml, /^<div class="project-markdown">/);
  assert.match(projectHtml, /<div class="project-markdown__table" tabindex="0"><table>/);
});
