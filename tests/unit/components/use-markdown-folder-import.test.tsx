import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import {
  MarkdownFolderImportButton,
  useMarkdownFolderImport,
  type MarkdownImportPatch,
  type MarkdownImportSnapshot,
} from "@/components/admin/markdown-folder-import";

function makeFile(
  content: string | Uint8Array,
  name: string,
  type: string,
  relativePath?: string,
) {
  const parts = typeof content === "string" ? [content] : [new Uint8Array(content)];
  const file = new File(parts, name, { type });
  if (relativePath) {
    Object.defineProperty(file, "webkitRelativePath", {
      configurable: true,
      value: relativePath,
    });
  }
  return file;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function FolderImportHarness({
  initialSnapshot,
  onPatch,
}: {
  initialSnapshot?: Partial<MarkdownImportSnapshot>;
  onPatch: (patch: MarkdownImportPatch) => void;
}) {
  const [snapshot, setSnapshot] = useState<MarkdownImportSnapshot>({
    title: "",
    excerpt: "",
    slug: "",
    slugLocked: false,
    cover: "",
    language: "",
    body: "",
    ...initialSnapshot,
  });

  const controller = useMarkdownFolderImport({
    scope: "articles",
    getSnapshot: () => snapshot,
    onApplyImport: (patch) => {
      onPatch(patch);
      setSnapshot((prev) => ({
        ...prev,
        title: patch.title ?? prev.title,
        excerpt: patch.excerpt ?? prev.excerpt,
        slug: patch.slug ?? prev.slug,
        cover: patch.coverKey ?? prev.cover,
        language: patch.language ?? prev.language,
        body: patch.body,
      }));
    },
  });

  return (
    <div>
      <MarkdownFolderImportButton
        importing={controller.importing}
        progress={controller.progress}
        onSelectFiles={controller.importFiles}
      />
      {controller.statusElement}
      {controller.dialogsElement}
      <pre data-testid="body-output">{snapshot.body}</pre>
    </div>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useMarkdownFolderImport", () => {
  test("无已有正文时解析 frontmatter、上传封面与正文图片并输出结构化 patch", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const formData = init?.body as FormData;
      const file = formData.get("file") as File;
      const kind = formData.get("kind");
      const key =
        kind === "cover"
          ? "media/articles/2026/12/cover.png"
          : `media/articles/2026/12/${file.name}`;
      return new Response(JSON.stringify({ key, url: `https://cdn.example.com/${key}` }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const onPatch = vi.fn<(patch: MarkdownImportPatch) => void>();
    render(
      <AdminIntlProvider>
        <FolderImportHarness onPatch={onPatch} />
      </AdminIntlProvider>,
    );

    const md = [
      "---",
      "title: 架构重构笔记",
      "excerpt: 消除 DOM Ref 渗漏",
      "slug: arch-refactor",
      "language: zh",
      "cover: assets/cover.png",
      "tags: [Next.js, 工程实践]",
      "---",
      "",
      "正文内容 ![示意图](assets/diagram.png)",
    ].join("\n");

    const files = [
      makeFile(md, "index.md", "text/markdown", "post/index.md"),
      makeFile(new Uint8Array([1, 2, 3]), "cover.png", "image/png", "post/assets/cover.png"),
      makeFile(new Uint8Array([4, 5, 6]), "diagram.png", "image/png", "post/assets/diagram.png"),
    ];

    const folderInput = screen.getByLabelText("选择包含 Markdown 与图片的文件夹");
    fireEvent.change(folderInput, { target: { files } });

    await waitFor(() => {
      expect(onPatch).toHaveBeenCalledTimes(1);
    });

    const patch = onPatch.mock.calls[0]?.[0];
    expect(patch).toEqual({
      title: "架构重构笔记",
      excerpt: "消除 DOM Ref 渗漏",
      slug: "arch-refactor",
      language: "zh",
      tags: ["Next.js", "工程实践"],
      coverKey: "media/articles/2026/12/cover.png",
      body: "正文内容 ![示意图](media/articles/2026/12/diagram.png)",
    });

    expect(screen.getByRole("status")).toHaveTextContent("已导入「index.md」，成功上传 2 张图片。");
  });

  test("已有正文时先弹出覆盖确认对话框，取消则不覆盖，确认后执行导入", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const onPatch = vi.fn<(patch: MarkdownImportPatch) => void>();
    render(
      <AdminIntlProvider>
        <FolderImportHarness
          initialSnapshot={{ body: "已有正文内容" }}
          onPatch={onPatch}
        />
      </AdminIntlProvider>,
    );

    const fileInput = screen.getByLabelText("选择单个 Markdown 文件");
    const mdFile = makeFile("# 新标题\n\n新正文内容", "new.md", "text/markdown");
    fireEvent.change(fileInput, { target: { files: [mdFile] } });

    expect(await screen.findByText("确认覆盖当前正文？")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(onPatch).not.toHaveBeenCalled();
    expect(screen.getByTestId("body-output")).toHaveTextContent("已有正文内容");

    // 再次选择并确认覆盖
    fireEvent.change(fileInput, { target: { files: [mdFile] } });
    expect(await screen.findByText("确认覆盖当前正文？")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认覆盖并导入" }));

    await waitFor(() => {
      expect(onPatch).toHaveBeenCalledTimes(1);
    });
    expect(onPatch.mock.calls[0]?.[0]).toMatchObject({
      title: "新标题",
      body: "新正文内容",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("首次受理的输入贯穿确认与上传，期间忽略新输入，完成后可重试", async () => {
    const user = userEvent.setup();
    const uploadStarted = createDeferred<void>();
    const releaseUpload = createDeferred<void>();
    const fetchMock = vi.fn<typeof fetch>(async () => {
      uploadStarted.resolve();
      await releaseUpload.promise;
      return new Response(
        JSON.stringify({
          key: "media/articles/2026/12/first.png",
          url: "https://cdn.example.com/media/articles/2026/12/first.png",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const onPatch = vi.fn<(patch: MarkdownImportPatch) => void>();
    render(
      <AdminIntlProvider>
        <FolderImportHarness initialSnapshot={{ body: "已有正文内容" }} onPatch={onPatch} />
      </AdminIntlProvider>,
    );

    const firstFiles = [
      makeFile(
        "---\ncover: missing.png\n---\n![缺失](missing.png)\n\n![有效](first.png)",
        "first.md",
        "text/markdown",
        "post/first.md",
      ),
      makeFile(new Uint8Array([1]), "first.png", "image/png", "post/first.png"),
    ];
    const competingRead = createDeferred<string>();
    const competingMarkdown = makeFile("# 第二个输入\n\n第二个正文", "second.md", "text/markdown");
    const competingText = vi.spyOn(competingMarkdown, "text").mockReturnValue(competingRead.promise);

    act(() => {
      fireEvent.change(screen.getByLabelText("选择包含 Markdown 与图片的文件夹"), {
        target: { files: firstFiles },
      });
      fireEvent.change(screen.getByLabelText("选择单个 Markdown 文件"), {
        target: { files: [competingMarkdown] },
      });
    });

    expect(await screen.findByText(/导入「first\.md」/)).toBeInTheDocument();
    expect(competingText).not.toHaveBeenCalled();
    await act(async () => {
      competingRead.resolve("# 第二个输入\n\n第二个正文");
      await competingRead.promise;
    });
    expect(screen.getByText(/导入「first\.md」/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "确认覆盖并导入" }));
    expect(await screen.findByText("发现 1 个图片问题")).toBeInTheDocument();

    const duringPreflight = makeFile("# 预检期间输入\n\n不应替换计划", "preflight.md", "text/markdown");
    const preflightText = vi.spyOn(duringPreflight, "text");
    fireEvent.change(screen.getByLabelText("选择单个 Markdown 文件"), {
      target: { files: [duringPreflight] },
    });
    expect(preflightText).not.toHaveBeenCalled();
    expect(screen.getByText("发现 1 个图片问题")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "跳过问题项并继续导入" }));
    await uploadStarted.promise;
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const duringUpload = makeFile("# 上传期间输入\n\n不应替换计划", "upload.md", "text/markdown");
    const uploadText = vi.spyOn(duringUpload, "text");
    fireEvent.change(screen.getByLabelText("选择单个 Markdown 文件"), {
      target: { files: [duringUpload] },
    });
    expect(uploadText).not.toHaveBeenCalled();

    const uploadForm = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    expect((uploadForm.get("file") as File).name).toBe("first.png");
    releaseUpload.resolve();
    await waitFor(() => expect(onPatch).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onPatch.mock.calls[0]?.[0]?.body).toBe(
      "![缺失](missing.png)\n\n![有效](media/articles/2026/12/first.png)",
    );

    fireEvent.change(screen.getByLabelText("选择单个 Markdown 文件"), {
      target: { files: [competingMarkdown] },
    });
    expect(await screen.findByText(/导入「second\.md」/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认覆盖并导入" }));
    await waitFor(() => expect(onPatch).toHaveBeenCalledTimes(2));
    expect(onPatch.mock.calls[1]?.[0]).toMatchObject({
      title: "第二个输入",
      body: "第二个正文",
    });
  });

  test("键盘确认覆盖后，焦点移到图片预检标题，回车不会跳过预检", async () => {
    const user = userEvent.setup();
    const onPatch = vi.fn();
    render(
      <AdminIntlProvider>
        <FolderImportHarness initialSnapshot={{ body: "已有正文内容" }} onPatch={onPatch} />
      </AdminIntlProvider>,
    );

    fireEvent.change(screen.getByLabelText("选择单个 Markdown 文件"), {
      target: { files: [makeFile("![缺失](missing.png)", "post.md", "text/markdown")] },
    });
    const overwrite = await screen.findByRole("button", { name: "确认覆盖并导入" });
    overwrite.focus();

    await user.keyboard("{Enter}");
    const preflight = await screen.findByRole("heading", { name: "发现 1 个图片问题" });
    await user.keyboard("{Enter}");

    expect(onPatch).not.toHaveBeenCalled();
    expect(preflight).toHaveFocus();
  });

  test("读取失败后释放导入会话并允许重试", async () => {
    const onPatch = vi.fn<(patch: MarkdownImportPatch) => void>();
    render(
      <AdminIntlProvider>
        <FolderImportHarness onPatch={onPatch} />
      </AdminIntlProvider>,
    );

    const markdown = makeFile("# 可重试标题\n\n可重试正文", "retry.md", "text/markdown");
    vi.spyOn(markdown, "text").mockRejectedValueOnce(new Error("读取中断"));
    const fileInput = screen.getByLabelText("选择单个 Markdown 文件");

    fireEvent.change(fileInput, { target: { files: [markdown] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("读取 Markdown 文件失败，请重试。");

    fireEvent.change(fileInput, { target: { files: [markdown] } });
    await waitFor(() => expect(onPatch).toHaveBeenCalledTimes(1));
    expect(onPatch.mock.calls[0]?.[0]?.body).toBe("可重试正文");
  });

  test("存在预检图片问题时弹出预检确认，跳过问题项后继续上传有效图片", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          key: "media/articles/2026/12/ok.png",
          url: "https://cdn.example.com/media/articles/2026/12/ok.png",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const onPatch = vi.fn<(patch: MarkdownImportPatch) => void>();
    render(
      <AdminIntlProvider>
        <FolderImportHarness initialSnapshot={{ cover: "media/existing-cover.jpg" }} onPatch={onPatch} />
      </AdminIntlProvider>,
    );

    const md = "![缺失](missing.png)\n\n![有效](ok.png)";
    const files = [
      makeFile(md, "index.md", "text/markdown", "post/index.md"),
      makeFile(new Uint8Array([1, 2]), "ok.png", "image/png", "post/ok.png"),
    ];

    fireEvent.change(screen.getByLabelText("选择包含 Markdown 与图片的文件夹"), {
      target: { files },
    });

    expect(await screen.findByText("发现 1 个图片问题")).toBeInTheDocument();
    expect(screen.getByText("missing.png")).toBeInTheDocument();
    expect(screen.getByText("文件夹中找不到该文件")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "跳过问题项并继续导入" }));

    await waitFor(() => {
      expect(onPatch).toHaveBeenCalledTimes(1);
    });

    expect(onPatch.mock.calls[0]?.[0]?.body).toBe(
      "![缺失](missing.png)\n\n![有效](media/articles/2026/12/ok.png)",
    );
    expect(screen.getByRole("status")).toHaveTextContent("已导入「index.md」，成功上传 1 张图片。");
  });

  test("部分图片上传失败时仍回填成功项并展示失败清单", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const formData = init?.body as FormData;
      const file = formData.get("file") as File;
      if (file.name === "bad.png") {
        return new Response(JSON.stringify({ error: "COS 写入超时" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          key: "media/articles/2026/12/good.png",
          url: "https://cdn.example.com/media/articles/2026/12/good.png",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const onPatch = vi.fn<(patch: MarkdownImportPatch) => void>();
    render(
      <AdminIntlProvider>
        <FolderImportHarness initialSnapshot={{ cover: "media/existing-cover.jpg" }} onPatch={onPatch} />
      </AdminIntlProvider>,
    );

    const md = "![好图](good.png)\n\n![坏图](bad.png)";
    const files = [
      makeFile(md, "index.md", "text/markdown", "post/index.md"),
      makeFile(new Uint8Array([1]), "good.png", "image/png", "post/good.png"),
      makeFile(new Uint8Array([2]), "bad.png", "image/png", "post/bad.png"),
    ];

    fireEvent.change(screen.getByLabelText("选择包含 Markdown 与图片的文件夹"), {
      target: { files },
    });

    await waitFor(() => {
      expect(onPatch).toHaveBeenCalledTimes(1);
    });

    expect(onPatch.mock.calls[0]?.[0]?.body).toBe(
      "![好图](media/articles/2026/12/good.png)\n\n![坏图](bad.png)",
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "已导入「index.md」（成功 1 张，失败 1 张，失败项保留原路径）：",
    );
    expect(alert).toHaveTextContent("bad.png: COS 写入超时");
  });
});
