import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { MarkdownFolderImportButton } from "@/components/admin/media-uploader";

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
  });
});
