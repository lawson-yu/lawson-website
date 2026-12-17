import { fireEvent, render } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { ContentCover } from "@/components/public-site/content-cover";
import { DEFAULT_CARD_COVER_PATH } from "@/lib/media-url";

describe("ContentCover", () => {
  test("无封面或非法路径时展示默认底纹、居中标题与右下角元信息", () => {
    const { container, rerender } = render(
      <ContentCover
        coverSrc={null}
        title="Field Notes · 观察笔记"
        category="界面实验"
        year={2025}
        variant="project"
      />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.coverMode).toBe("default");
    expect(root.querySelector("img")).toHaveAttribute("src", expect.stringContaining(encodeURIComponent(DEFAULT_CARD_COVER_PATH)));
    expect(root).toHaveTextContent("Field Notes · 观察笔记");
    expect(root).toHaveTextContent("界面实验 · 2025");

    rerender(
      <ContentCover
        coverSrc="javascript:alert(1)"
        title="无标签文章"
        category={null}
        year={2026}
        variant="article"
      />,
    );

    const articleRoot = container.firstElementChild as HTMLElement;
    expect(articleRoot.dataset.coverMode).toBe("default");
    expect(articleRoot.querySelector("img")).toHaveAttribute("src", expect.stringContaining(encodeURIComponent(DEFAULT_CARD_COVER_PATH)));
    expect(articleRoot).toHaveTextContent("无标签文章");
    expect(articleRoot).toHaveTextContent("2026");
    expect(articleRoot.textContent).not.toContain("· 2026");
  });

  test("配置了有效封面图时仅渲染原图，不叠加标题或元信息", () => {
    const { container, rerender } = render(
      <ContentCover
        coverSrc="https://media.lawson-codes.dev/media/2026/11/cover.jpg"
        title="真实封面作品"
        category="开发工具"
        year={2025}
        variant="project"
      />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.coverMode).toBe("image");
    expect(root.querySelector("img")).toHaveAttribute(
      "src",
      "https://media.lawson-codes.dev/media/2026/11/cover.jpg",
    );
    expect(root).not.toHaveTextContent("真实封面作品");
    expect(root).not.toHaveTextContent("开发工具");
    expect(root).not.toHaveTextContent("2025");

    rerender(
      <ContentCover
        coverSrc="/uploads/media/2026/11/local.jpg"
        title="本地封面"
        category="工程实践"
        year={2026}
        variant="article"
      />,
    );
    expect((container.firstElementChild as HTMLElement).querySelector("img")).toHaveAttribute(
      "src",
      "/uploads/media/2026/11/local.jpg",
    );
  });

  test("自定义封面加载失败时降级为默认封面，更换新地址后恢复", () => {
    const { container, rerender } = render(
      <ContentCover
        coverSrc="/uploads/media/2026/11/broken.jpg"
        title="加载失败回退示例"
        category="工程实践"
        year={2026}
        variant="article"
      />,
    );

    fireEvent.error(container.querySelector("img")!);

    const fallbackRoot = container.firstElementChild as HTMLElement;
    expect(fallbackRoot.dataset.coverMode).toBe("default");
    expect(fallbackRoot.querySelector("img")).toHaveAttribute("src", expect.stringContaining(encodeURIComponent(DEFAULT_CARD_COVER_PATH)));
    expect(fallbackRoot).toHaveTextContent("加载失败回退示例");
    expect(fallbackRoot).toHaveTextContent("工程实践 · 2026");

    rerender(
      <ContentCover
        coverSrc="/uploads/media/2026/11/fixed.jpg"
        title="加载失败回退示例"
        category="工程实践"
        year={2026}
        variant="article"
      />,
    );

    const recoveredRoot = container.firstElementChild as HTMLElement;
    expect(recoveredRoot.dataset.coverMode).toBe("image");
    expect(recoveredRoot.querySelector("img")).toHaveAttribute(
      "src",
      "/uploads/media/2026/11/fixed.jpg",
    );
  });
});
