import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  prepareReadingDocument,
  ReadingMarkdown,
} from "@/components/public-site/reading-markdown";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("阅读正文交互：代码块复制与图片放大灯箱", () => {
  test("点击代码块复制按钮复制纯代码内容（不含尾部多余换行）并在 2 秒后恢复状态", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      <ReadingMarkdown
        markdown={"```bash\ndocker compose up -d\n```"}
        variant="article"
      />,
    );

    const copyButton = screen.getByRole("button", { name: "复制" });
    await act(async () => {
      fireEvent.click(copyButton);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith("docker compose up -d");
    expect(screen.getByRole("button", { name: "已复制" })).toHaveAttribute("data-copied", "true");

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.getByRole("button", { name: "复制" })).not.toHaveAttribute("data-copied");
  });

  test("开启图片灯箱后点击正文图片打开预览并支持关闭", async () => {
    render(
      <ReadingMarkdown
        markdown={"![Docker 架构图](/images/docker-arch.png)\n\n![部署流程](/images/deploy-flow.png)"}
        variant="article"
        enableImageLightbox
      />,
    );

    expect(screen.queryByRole("button", { name: "关闭预览" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "放大查看图片：Docker 架构图" }));

    // 灯箱按需加载，等待其出现。
    expect(await screen.findByRole("button", { name: "关闭预览" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下一张" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "关闭预览" }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "关闭预览" })).not.toBeInTheDocument();
    });
  });

  test("复用准备后的正文时，链接图片不进灯箱且独立同 URL 图片可打开", async () => {
    const markdown = [
      "[![链接图](/images/shared.png)](https://example.com)",
      "![独立图](/images/shared.png)",
    ].join("\n\n");
    const preparedDocument = prepareReadingDocument(markdown, {
      variant: "article",
      enableImageLightbox: true,
    });

    render(<ReadingMarkdown preparedDocument={preparedDocument} />);

    expect(screen.getByRole("link", { name: "链接图" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "放大查看图片：独立图" }));

    expect(await screen.findByRole("button", { name: "关闭预览" })).toBeInTheDocument();
  });
});
