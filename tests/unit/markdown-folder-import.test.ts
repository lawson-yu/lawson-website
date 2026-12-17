import { describe, expect, test } from "vitest";
import {
  MAX_IMPORT_IMAGE_BYTES,
  analyzeMarkdownFolderImport,
  executeMarkdownFolderImport,
  normalizeImportFiles,
  selectRootMarkdownFile,
  type ImportFileEntry,
} from "@/lib/markdown-folder-import";

type MockFile = {
  name: string;
  size: number;
  type: string;
  webkitRelativePath?: string;
};

function makeEntry(
  relativePath: string,
  options?: { size?: number; type?: string },
): ImportFileEntry<MockFile> {
  const parts = relativePath.split("/");
  const name = parts[parts.length - 1] ?? relativePath;
  return {
    relativePath,
    name,
    size: options?.size ?? 1024,
    type: options?.type ?? "image/png",
    file: {
      name,
      size: options?.size ?? 1024,
      type: options?.type ?? "image/png",
      webkitRelativePath: relativePath,
    },
  };
}

describe("Markdown 文件夹导入核心逻辑", () => {
  describe("根目录 Markdown 文件选择与路径归一化", () => {
    test("带文件夹前缀的 webkitRelativePath 会剥离公共根目录并选中唯一根目录 md", () => {
      const entries = normalizeImportFiles<MockFile>([
        { name: "post.md", size: 120, type: "text/markdown", webkitRelativePath: "my-post/post.md" },
        { name: "01.png", size: 512, type: "image/png", webkitRelativePath: "my-post/assets/01.png" },
      ]);

      expect(entries.map((entry) => entry.relativePath)).toEqual(["post.md", "assets/01.png"]);
      const selection = selectRootMarkdownFile(entries);
      expect(selection).toEqual({
        ok: true,
        entry: entries[0],
      });
    });

    test("多个根目录 md 时优先选 index.md（不区分大小写），否则按文件名排序选第一个并忽略子目录 md", () => {
      const withIndex = [
        makeEntry("zeta.md", { type: "text/markdown" }),
        makeEntry("docs/alpha.md", { type: "text/markdown" }),
        makeEntry("INDEX.MD", { type: "text/markdown" }),
      ];
      const indexSelection = selectRootMarkdownFile(withIndex);
      expect(indexSelection.ok).toBe(true);
      if (indexSelection.ok) {
        expect(indexSelection.entry.name).toBe("INDEX.MD");
      }

      const withoutIndex = [
        makeEntry("docs/00-sub.md", { type: "text/markdown" }),
        makeEntry("b-notes.md", { type: "text/markdown" }),
        makeEntry("a-draft.md", { type: "text/markdown" }),
      ];
      const sortedSelection = selectRootMarkdownFile(withoutIndex);
      expect(sortedSelection.ok).toBe(true);
      if (sortedSelection.ok) {
        expect(sortedSelection.entry.name).toBe("a-draft.md");
      }
    });

    test("根目录没有 md 文件时返回错误（即使子目录有 md）", () => {
      const entries = [
        makeEntry("nested/readme.md", { type: "text/markdown" }),
        makeEntry("assets/01.png"),
      ];
      expect(selectRootMarkdownFile(entries)).toEqual({
        ok: false,
        reason: "NO_MARKDOWN_IN_ROOT",
      });
    });

    test("单个 md 文件（无 webkitRelativePath）可直接识别", () => {
      const entries = normalizeImportFiles<MockFile>([
        { name: "single.md", size: 80, type: "text/markdown", webkitRelativePath: "" },
      ]);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.relativePath).toBe("single.md");
      const selection = selectRootMarkdownFile(entries);
      expect(selection.ok).toBe(true);
    });
  });

  describe("Markdown 图片解析、路径过滤、去重与标题封面提取", () => {
    test("跳过代码块中的图片示例，保留外链与站内路径，忽略未引用文件并去重重复引用", async () => {
      const markdown = [
        "",
        "# 架构演进记录",
        "",
        "![封面图](./assets/01-cover.png)",
        "",
        "```markdown",
        "![示例图](./assets/ignored-in-code.png)",
        "```",
        "",
        "![架构图](assets/diagram%20v1.webp \"系统架构\")",
        "",
        "![外链](https://example.com/a.png)",
        "![站内](/images/static.png)",
        "![已有媒体](media/2026/11/existing.jpg)",
        "",
        "再次引用架构图：![架构图复用](./assets/diagram%20v1.webp)",
      ].join("\n");

      const files = [
        makeEntry("index.md", { type: "text/markdown" }),
        makeEntry("assets/01-cover.png"),
        makeEntry("assets/diagram v1.webp", { type: "image/webp" }),
        makeEntry("assets/src/design.png"),
        makeEntry("assets/ignored-in-code.png"),
      ];

      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "",
        currentCover: "",
      });

      expect(plan.issues).toEqual([]);
      expect(plan.extractedTitle).toBe("架构演进记录");
      expect(plan.coverCandidate?.relativePath).toBe("assets/01-cover.png");
      expect(plan.coverRemovedFromBodyStart).toBe(true);
      expect(plan.bodyImagesToUpload.map((item) => item.relativePath)).toEqual([
        "assets/diagram v1.webp",
      ]);

      const uploadedCalls: Array<{ name: string; kind: "cover" | "body" }> = [];
      const progressEvents: Array<[number, number]> = [];
      const result = await executeMarkdownFolderImport({
        plan,
        uploadImage: async (file, kind) => {
          uploadedCalls.push({ name: file.name, kind });
          if (kind === "cover") {
            return { key: "media/2026/12/cover-1.jpg", url: "/uploads/media/2026/12/cover-1.jpg" };
          }
          return { key: "media/2026/12/diagram-1.webp", url: "/uploads/media/2026/12/diagram-1.webp" };
        },
        onProgress: (completed, total) => {
          progressEvents.push([completed, total]);
        },
      });

      expect(uploadedCalls).toEqual([
        { name: "01-cover.png", kind: "cover" },
        { name: "diagram v1.webp", kind: "body" },
      ]);
      expect(progressEvents).toEqual([
        [1, 2],
        [2, 2],
      ]);
      expect(result.extractedTitle).toBe("架构演进记录");
      expect(result.coverKey).toBe("media/2026/12/cover-1.jpg");
      expect(result.coverUrl).toBe("/uploads/media/2026/12/cover-1.jpg");
      expect(result.failedUploads).toEqual([]);
      expect(result.body).toBe(
        [
          "```markdown",
          "![示例图](./assets/ignored-in-code.png)",
          "```",
          "",
          "![架构图](media/2026/12/diagram-1.webp \"系统架构\")",
          "",
          "![外链](https://example.com/a.png)",
          "![站内](/images/static.png)",
          "![已有媒体](media/2026/11/existing.jpg)",
          "",
          "再次引用架构图：![架构图复用](media/2026/12/diagram-1.webp)",
        ].join("\n"),
      );
    });

    test("标题与封面已有内容时不提取标题、不覆盖封面、不移除首行图片", async () => {
      const markdown = [
        "# 原文标题",
        "",
        "![首图](./assets/01-cover.png)",
        "",
        "正文内容",
      ].join("\n");

      const files = [
        makeEntry("post.md", { type: "text/markdown" }),
        makeEntry("assets/01-cover.png"),
      ];

      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "post.md",
        files,
        currentTitle: "已填写标题",
        currentCover: "media/2026/10/custom-cover.jpg",
      });

      expect(plan.extractedTitle).toBeNull();
      expect(plan.coverCandidate).toBeNull();
      expect(plan.coverRemovedFromBodyStart).toBe(false);
      expect(plan.bodyImagesToUpload.map((item) => item.relativePath)).toEqual([
        "assets/01-cover.png",
      ]);

      const result = await executeMarkdownFolderImport({
        plan,
        uploadImage: async () => ({
          key: "media/2026/12/body-img.webp",
          url: "/uploads/media/2026/12/body-img.webp",
        }),
      });

      expect(result.coverKey).toBeNull();
      expect(result.body).toBe(
        [
          "# 原文标题",
          "",
          "![首图](media/2026/12/body-img.webp)",
          "",
          "正文内容",
        ].join("\n"),
      );
    });

    test("封面图位于正文开头且在正文后文再次出现时，移除开头行并仍按 body 上传替换后文", async () => {
      const markdown = [
        "![封面](./assets/hero.png)",
        "",
        "正文段落",
        "",
        "![再次引用](./assets/hero.png)",
      ].join("\n");

      const files = [
        makeEntry("post.md", { type: "text/markdown" }),
        makeEntry("assets/hero.png"),
      ];

      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "post.md",
        files,
        currentTitle: "",
        currentCover: "",
      });

      expect(plan.coverCandidate?.relativePath).toBe("assets/hero.png");
      expect(plan.coverRemovedFromBodyStart).toBe(true);
      expect(plan.bodyImagesToUpload.map((item) => item.relativePath)).toEqual([
        "assets/hero.png",
      ]);

      const kinds: string[] = [];
      const result = await executeMarkdownFolderImport({
        plan,
        uploadImage: async (_file, kind) => {
          kinds.push(kind);
          return kind === "cover"
            ? { key: "media/cover.jpg", url: "/uploads/media/cover.jpg" }
            : { key: "media/body.webp", url: "/uploads/media/body.webp" };
        },
      });

      expect(kinds).toEqual(["cover", "body"]);
      expect(result.coverKey).toBe("media/cover.jpg");
      expect(result.body).toBe(
        [
          "正文段落",
          "",
          "![再次引用](media/body.webp)",
        ].join("\n"),
      );
    });

    test("无 cover 关键字时回退选第一张本地图作封面，无本地图时封面保持空", () => {
      const withLocal = analyzeMarkdownFolderImport({
        markdown: "![图一](./a.png)\n![图二](./b.jpg)",
        markdownFileName: "post.md",
        files: [makeEntry("a.png"), makeEntry("b.jpg")],
        currentTitle: "",
        currentCover: "",
      });
      expect(withLocal.coverCandidate?.relativePath).toBe("a.png");

      const withoutLocal = analyzeMarkdownFolderImport({
        markdown: "![外链](https://example.com/a.png)",
        markdownFileName: "post.md",
        files: [makeEntry("post.md", { type: "text/markdown" })],
        currentTitle: "",
        currentCover: "",
      });
      expect(withoutLocal.coverCandidate).toBeNull();
    });
  });

  describe("预检校验与局部失败容错", () => {
    test("预检能识别缺失文件、不支持格式与超大文件，并在跳过后仅上传合法图片", async () => {
      const markdown = [
        "![缺失](./assets/missing.png)",
        "![动图](./assets/anim.svg)",
        "![大图](./assets/huge.png)",
        "![正常](./assets/ok.jpg)",
      ].join("\n");

      const files = [
        makeEntry("assets/anim.svg", { type: "image/svg+xml" }),
        makeEntry("assets/huge.png", { size: MAX_IMPORT_IMAGE_BYTES + 1 }),
        makeEntry("assets/ok.jpg", { type: "image/jpeg" }),
      ];

      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "标题",
        currentCover: "media/existing.jpg",
      });

      expect(plan.issues).toEqual([
        { relativePath: "assets/missing.png", fileName: "missing.png", reason: "missing" },
        { relativePath: "assets/anim.svg", fileName: "anim.svg", reason: "unsupported_format" },
        { relativePath: "assets/huge.png", fileName: "huge.png", reason: "file_too_large" },
      ]);

      const result = await executeMarkdownFolderImport({
        plan,
        skipIssuePaths: true,
        uploadImage: async () => ({
          key: "media/ok.webp",
          url: "/uploads/media/ok.webp",
        }),
      });

      expect(result.skippedPaths).toEqual([
        "assets/missing.png",
        "assets/anim.svg",
        "assets/huge.png",
      ]);
      expect(result.totalUploaded).toBe(1);
      expect(result.body).toBe(
        [
          "![缺失](./assets/missing.png)",
          "![动图](./assets/anim.svg)",
          "![大图](./assets/huge.png)",
          "![正常](media/ok.webp)",
        ].join("\n"),
      );
    });

    test("部分图片上传失败时保留成功替换并列出失败清单", async () => {
      const markdown = [
        "![图一](./assets/one.png)",
        "![图二](./assets/two.png)",
      ].join("\n");

      const files = [
        makeEntry("assets/one.png"),
        makeEntry("assets/two.png"),
      ];

      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "标题",
        currentCover: "media/existing.jpg",
      });

      const result = await executeMarkdownFolderImport({
        plan,
        uploadImage: async (file) => {
          if (file.name === "two.png") {
            throw new Error("Network timeout");
          }
          return { key: "media/one.webp", url: "/uploads/media/one.webp" };
        },
      });

      expect(result.totalUploaded).toBe(1);
      expect(result.failedUploads).toEqual([
        {
          relativePath: "assets/two.png",
          fileName: "two.png",
          kind: "body",
          error: "Network timeout",
        },
      ]);
      expect(result.body).toBe(
        [
          "![图一](media/one.webp)",
          "![图二](./assets/two.png)",
        ].join("\n"),
      );
    });

    test("解析 YAML Frontmatter 优先提取标题、摘要、slug、语言、封面与标签，并剥离 Frontmatter", async () => {
      const markdown = [
        "---",
        'title: "40 分钟上手 Docker"',
        'excerpt: "从跑通第一个容器到 Compose 全栈上线的实战指南。"',
        "slug: docker-quickstart",
        "language: zh",
        'cover: "./assets/01-cover.png"',
        "tags:",
        "  - Docker",
        "  - DevOps",
        "---",
        "",
        "# 40 分钟上手 Docker",
        "",
        "![封面](./assets/01-cover.png)",
        "",
        "正文第一段说明。",
      ].join("\n");

      const files = [makeEntry("assets/01-cover.png")];

      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "",
        currentCover: "",
        currentExcerpt: "",
        currentSlug: "",
        currentLanguage: "",
      });

      expect(plan.extractedTitle).toBe("40 分钟上手 Docker");
      expect(plan.extractedExcerpt).toBe("从跑通第一个容器到 Compose 全栈上线的实战指南。");
      expect(plan.extractedSlug).toBe("docker-quickstart");
      expect(plan.extractedLanguage).toBe("zh");
      expect(plan.extractedTags).toEqual(["Docker", "DevOps"]);
      expect(plan.coverCandidate?.relativePath).toBe("assets/01-cover.png");
      expect(plan.coverRemovedFromBodyStart).toBe(true);
      expect(plan.coverBodyLineIndex).toBe(0);

      const result = await executeMarkdownFolderImport({
        plan,
        uploadImage: async () => ({
          key: "media/articles/2026/12/cover.jpg",
          url: "/uploads/media/articles/2026/12/cover.jpg",
        }),
      });
      expect(result.coverKey).toBe("media/articles/2026/12/cover.jpg");
      expect(result.body).toBe("正文第一段说明。");
    });

    test("封面上传失败时保留正文首图不丢图；标题已填时仍可识别首行标题后的封面并去重", async () => {
      const markdown = [
        "# 已手填的标题",
        "",
        "![封面](./assets/01-cover.png)",
        "",
        "正文内容。",
      ].join("\n");

      const files = [makeEntry("assets/01-cover.png")];
      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "已手填的标题",
        currentCover: "",
      });

      expect(plan.coverCandidate?.relativePath).toBe("assets/01-cover.png");
      expect(plan.coverRemovedFromBodyStart).toBe(true);
      expect(plan.bodyImagesToUpload).toHaveLength(0);

      const failedResult = await executeMarkdownFolderImport({
        plan,
        uploadImage: async () => {
          throw new Error("COS 503");
        },
      });
      expect(failedResult.coverKey).toBeNull();
      expect(failedResult.failedUploads).toHaveLength(1);
      expect(failedResult.body).toContain("![封面](./assets/01-cover.png)");

      const okResult = await executeMarkdownFolderImport({
        plan,
        uploadImage: async () => ({
          key: "media/articles/2026/12/cover.jpg",
          url: "/uploads/media/articles/2026/12/cover.jpg",
        }),
      });
      expect(okResult.coverKey).toBe("media/articles/2026/12/cover.jpg");
      expect(okResult.body).not.toContain("![封面]");
      expect(okResult.body).toContain("正文内容。");
    });

    test("跳过行内代码与缩进代码块中的图片示例，支持含括号路径与引用式图片，且显式 frontmatter cover 不静默回退", async () => {
      const markdown = [
        "---",
        "slug: my-custom-slug",
        'cover: "./assets/missing-cover.png"',
        "---",
        "",
        "教程行内示例：`![示例](./assets/inline-only.png)` 不会被当作真实图片。",
        "",
        "    ![缩进代码](./assets/indented-only.png)",
        "",
        "![带括号截图](./assets/shot(1).png \"带括号\")",
        "",
        "![引用图][arch]",
        "",
        "[arch]: ./assets/ref-arch.webp",
      ].join("\n");

      const files = [
        makeEntry("assets/shot(1).png"),
        makeEntry("assets/ref-arch.webp", { type: "image/webp" }),
      ];

      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "已有标题",
        currentCover: "",
        currentSlug: "draft-1234567890ab",
        slugLocked: false,
      });

      // 自动生成的 draft-xxx 占位 slug 允许被 frontmatter.slug 覆盖
      expect(plan.extractedSlug).toBe("my-custom-slug");
      // 显式指定了缺失的 frontmatter.cover 时，应记录缺失问题且不回退抓取正文首图
      expect(plan.coverCandidate).toBeNull();
      expect(plan.issues).toEqual([
        {
          relativePath: "assets/missing-cover.png",
          fileName: "missing-cover.png",
          reason: "missing",
        },
      ]);
      expect(plan.bodyImagesToUpload.map((item) => item.relativePath)).toEqual([
        "assets/shot(1).png",
        "assets/ref-arch.webp",
      ]);

      // slugLocked 为 true 时不回填 slug
      const lockedPlan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "已有标题",
        currentCover: "",
        currentSlug: "",
        slugLocked: true,
      });
      expect(lockedPlan.extractedSlug).toBeNull();

      const result = await executeMarkdownFolderImport({
        plan,
        skipIssuePaths: true,
        uploadImage: async (file) => ({
          key: `media/articles/2026/12/${file.name}`,
          url: `/uploads/media/articles/2026/12/${file.name}`,
        }),
      });

      expect(result.body).toContain("`![示例](./assets/inline-only.png)`");
      expect(result.body).toContain("    ![缩进代码](./assets/indented-only.png)");
      expect(result.body).toContain('![带括号截图](media/articles/2026/12/shot(1).png "带括号")');
      expect(result.body).toContain("[arch]: media/articles/2026/12/ref-arch.webp");
    });

    test("无 Frontmatter 且摘要为空时，跳过标题与图片提取首段纯文本并自然截断；已有摘要时不覆盖", () => {
      const markdown = [
        "# Docker 指南",
        "",
        "![封面](./assets/01-cover.png)",
        "",
        "写代码最让人崩溃的一句话，大概就是**“在我电脑上明明能跑”**。用 `docker run` 搭配 [Compose](https://docs.docker.com) 可以一键解决环境一致性问题。",
        "",
        "第二段不会被混入摘要。",
      ].join("\n");

      const files = [makeEntry("assets/01-cover.png")];

      const planEmpty = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "",
        currentCover: "",
        currentExcerpt: "",
      });

      expect(planEmpty.extractedExcerpt).toBe(
        "写代码最让人崩溃的一句话，大概就是“在我电脑上明明能跑”。用 docker run 搭配 Compose 可以一键解决环境一致性问题。",
      );

      const planFilled = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: "index.md",
        files,
        currentTitle: "已有标题",
        currentCover: "media/existing.jpg",
        currentExcerpt: "手写摘要",
      });

      expect(planFilled.extractedTitle).toBeNull();
      expect(planFilled.extractedExcerpt).toBeNull();
    });
  });
});
