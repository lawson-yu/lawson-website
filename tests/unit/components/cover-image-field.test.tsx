import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { CoverImageField } from "@/components/admin/media-uploader";

describe("CoverImageField", () => {
  test("输入合法媒体键后展示预览与清除按钮，点击清除后清空状态", async () => {
    const user = userEvent.setup();
    render(
      <AdminIntlProvider>
        <CoverImageField id="cover-image" name="coverImageKey" />
      </AdminIntlProvider>,
    );

    const input = screen.getByRole("textbox", { name: "封面图片" });
    expect(input).toHaveValue("");
    expect(screen.queryByRole("button", { name: "清除封面" })).not.toBeInTheDocument();

    await user.type(input, "media/2026/11/cover.jpg");

    expect(input).toHaveValue("media/2026/11/cover.jpg");
    expect(screen.getByRole("img", { name: "封面预览" })).toHaveAttribute(
      "src",
      "/uploads/media/2026/11/cover.jpg",
    );

    const clearButton = screen.getByRole("button", { name: "清除封面" });
    await user.click(clearButton);

    expect(input).toHaveValue("");
    expect(screen.queryByRole("img", { name: "封面预览" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "清除封面" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("已清除封面，保存后生效。");
  });

  test("传入服务端 mediaBaseUrl 时初始与编辑预览均拼接外部媒体域名", async () => {
    const user = userEvent.setup();
    render(
      <AdminIntlProvider>
        <CoverImageField
          id="cover-image-cos"
          name="coverImageKey"
          initialValue="media/2026/12/initial.jpg"
          mediaBaseUrl="https://media.lawsonlab.dev"
        />
      </AdminIntlProvider>,
    );

    expect(screen.getByRole("img", { name: "封面预览" })).toHaveAttribute(
      "src",
      "https://media.lawsonlab.dev/media/2026/12/initial.jpg",
    );

    const input = screen.getByRole("textbox", { name: "封面图片" });
    await user.clear(input);
    await user.type(input, "media/2026/12/updated.jpg");
    expect(screen.getByRole("img", { name: "封面预览" })).toHaveAttribute(
      "src",
      "https://media.lawsonlab.dev/media/2026/12/updated.jpg",
    );
  });
});
