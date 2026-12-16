import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { MarkdownFolderImportButton } from "@/components/admin/markdown-folder-import";
import { MarkdownPreviewPane } from "@/components/admin/markdown-body-field";

describe("MarkdownFolderImportButton", () => {
  test("在清空 input.value 之前拷贝文件列表，避免实时 FileList 被浏览器清空导致导入无响应", async () => {
    const onSelectFiles = vi.fn<(files: File[] | null) => Promise<void>>(async () => {});
    render(
      <AdminIntlProvider>
        <MarkdownFolderImportButton
          importing={false}
          progress={null}
          onSelectFiles={onSelectFiles}
        />
      </AdminIntlProvider>,
    );

    const input = screen.getByLabelText("选择包含 Markdown 与图片的文件夹") as HTMLInputElement;
    const mdFile = new File(["# Hello"], "index.md", { type: "text/markdown" });

    // 模拟真实浏览器的实时 FileList：当 input.value 被置空时，同一份 FileList 引用的 length 立即变为 0。
    const backingFiles: File[] = [mdFile];
    const liveFileList = {
      get length() {
        return backingFiles.length;
      },
      item(index: number) {
        return backingFiles[index] ?? null;
      },
      [Symbol.iterator]() {
        return backingFiles[Symbol.iterator]();
      },
    } as unknown as FileList;

    Object.defineProperty(input, "files", {
      configurable: true,
      get: () => liveFileList,
    });
    Object.defineProperty(input, "value", {
      configurable: true,
      get: () => (backingFiles.length ? "C:\\fakepath\\index.md" : ""),
      set(next: string) {
        if (next === "") {
          backingFiles.length = 0;
        }
      },
    });

    fireEvent.change(input);

    expect(onSelectFiles).toHaveBeenCalledTimes(1);
    const passed = onSelectFiles.mock.calls[0]?.[0];
    expect(passed).toHaveLength(1);
    expect(passed?.[0]?.name).toBe("index.md");

    // 同时支持点击选择单个 .md 文件
    const singleFileInput = screen.getByLabelText("选择单个 Markdown 文件") as HTMLInputElement;
    expect(singleFileInput).not.toHaveAttribute("webkitdirectory");
    const singleMd = new File(["# Single"], "single.md", { type: "text/markdown" });
    fireEvent.change(singleFileInput, { target: { files: [singleMd] } });
    expect(onSelectFiles).toHaveBeenCalledTimes(2);
    expect(onSelectFiles.mock.calls[1]?.[0]?.[0]?.name).toBe("single.md");
  });
});

describe("MarkdownPreviewPane", () => {
  test("空内容展示提示，非空正文按 mediaBaseUrl 解析图片并渲染 Markdown", () => {
    const { rerender } = render(
      <AdminIntlProvider>
        <MarkdownPreviewPane markdown="   " variant="article" lang="zh" />
      </AdminIntlProvider>,
    );

    expect(screen.getByRole("region", { name: "预览" })).toHaveTextContent("正文为空，暂无可预览内容。");

    rerender(
      <AdminIntlProvider>
        <MarkdownPreviewPane
          markdown={"## 章节标题\n\n![架构图](media/articles/2026/12/demo.png)"}
          variant="article"
          lang="zh"
          mediaBaseUrl="https://cdn.example.com"
        />
      </AdminIntlProvider>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "章节标题" })).toBeInTheDocument();
    const img = screen.getByRole("img", { name: "架构图" });
    expect(img).toHaveAttribute("src", "https://cdn.example.com/media/articles/2026/12/demo.png");
  });
});
