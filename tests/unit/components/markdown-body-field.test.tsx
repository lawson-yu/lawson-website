import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { MarkdownBodyField } from "@/components/admin/markdown-body-field";
import { useMarkdownFolderImport } from "@/components/admin/markdown-folder-import";

function BodyFieldHarness({ initialBody = "" }: { initialBody?: string }) {
  const [body, setBody] = useState(initialBody);
  const folderImport = useMarkdownFolderImport({
    scope: "articles",
    getSnapshot: () => ({
      title: "",
      excerpt: "",
      slug: "",
      slugLocked: false,
      cover: "",
      language: "zh",
      body,
    }),
    onApplyImport: (patch) => {
      setBody(patch.body);
    },
  });

  return (
    <MarkdownBodyField
      id="article-body"
      name="body"
      label="正文"
      scope="articles"
      previewVariant="article"
      value={body}
      onChange={setBody}
      lang="zh"
      mediaBaseUrl="https://cdn.example.com"
      folderImport={folderImport}
    />
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MarkdownBodyField", () => {
  test("上传单张正文图片后在光标处插入 Markdown 片段并同步预览", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            key: "media/articles/2026/12/chart.png",
            url: "https://cdn.example.com/media/articles/2026/12/chart.png",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    render(
      <AdminIntlProvider>
        <BodyFieldHarness initialBody={"第一段"} />
      </AdminIntlProvider>,
    );

    const textarea = screen.getByRole("textbox", { name: "正文" }) as HTMLTextAreaElement;
    textarea.setSelectionRange(3, 3);

    const fileInput = screen.getByLabelText("选择正文图片文件");
    const imageFile = new File([new Uint8Array([1, 2, 3])], "chart.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [imageFile] } });

    await waitFor(() => {
      expect(textarea).toHaveValue("第一段\n\n![chart](media/articles/2026/12/chart.png)\n");
    });

    await user.click(screen.getByRole("button", { name: "预览" }));
    expect(textarea).not.toBeVisible();
    const previewImg = screen.getByRole("img", { name: "chart" });
    expect(previewImg).toHaveAttribute(
      "src",
      "https://cdn.example.com/media/articles/2026/12/chart.png",
    );

    await user.click(screen.getByRole("button", { name: "返回编辑" }));
    expect(textarea).toBeVisible();
  });
});
