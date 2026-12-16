import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState, type FormEvent } from "react";
import { describe, expect, test, vi } from "vitest";
import {
  ContentEditorConfirmDialog,
  isContentSubmitIntent,
  resolveContentSubmitConfirmation,
  useContentEditorSubmission,
} from "@/components/admin/content-editor-submission";

function TestEditorForm({
  isPublished = false,
  slugIsFixed = false,
  onSubmitted,
}: {
  isPublished?: boolean;
  slugIsFixed?: boolean;
  onSubmitted: (intent: string) => void;
}) {
  const [slug, setSlug] = useState("demo-slug");
  const {
    confirmation,
    requestConfirmation,
    confirmPendingSubmission,
    cancelConfirmation,
  } = useContentEditorSubmission();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement)) return;
    if (!isContentSubmitIntent(submitter.value)) return;

    const decision = resolveContentSubmitConfirmation({
      intent: submitter.value,
      isPublished,
      slugIsFixed,
      currentSlug: slug,
      savedSlug: "saved-slug",
      messages: {
        updatePublished: "保存后将立即更新公开内容。",
        firstPublish: (nextSlug) => `确认首次发布到 ${nextSlug} 吗？`,
        republish: (nextSlug) => `确认重新发布到 ${nextSlug} 吗？`,
        withdraw: "确认撤下公开内容吗？",
      },
    });

    const label = submitter.textContent?.trim() || "确认";
    if (!requestConfirmation(event, { decision, title: label, confirmLabel: label, submitter })) {
      return;
    }

    event.preventDefault();
    onSubmitted(submitter.value);
  }

  return (
    <form onSubmit={handleSubmit}>
      <input
        aria-label="slug"
        name="slug"
        value={slug}
        onChange={(event) => setSlug(event.target.value)}
      />
      <button type="submit" name="intent" value="save">
        保存草稿
      </button>
      <button type="submit" name="intent" value="publish">
        确认并发布
      </button>
      <ContentEditorConfirmDialog
        confirmation={confirmation}
        cancelLabel="取消"
        onCancel={cancelConfirmation}
        onConfirm={confirmPendingSubmission}
      />
    </form>
  );
}

function submitWithButton(form: HTMLFormElement, submitter: HTMLElement) {
  const event = new Event("submit", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "submitter", { value: submitter, configurable: true });
  act(() => {
    form.dispatchEvent(event);
  });
}

describe("ContentEditorSubmission", () => {
  test("仅接受 save / publish / withdraw 作为合法提交意图", () => {
    expect(isContentSubmitIntent("save")).toBe(true);
    expect(isContentSubmitIntent("publish")).toBe(true);
    expect(isContentSubmitIntent("withdraw")).toBe(true);
    expect(isContentSubmitIntent("delete")).toBe(false);
    expect(isContentSubmitIntent("")).toBe(false);
  });

  test("草稿保存无需弹窗直接提交，首次发布拦截并在取消后不触发重提交", () => {
    const onSubmitted = vi.fn();
    const requestSubmitSpy = vi
      .spyOn(HTMLFormElement.prototype, "requestSubmit")
      .mockImplementation(() => {});

    render(<TestEditorForm onSubmitted={onSubmitted} />);

    const form = screen.getByLabelText("slug").closest("form");
    expect(form).not.toBeNull();

    // 1. 草稿保存无需确认
    const saveButton = screen.getByRole("button", { name: "保存草稿" });
    submitWithButton(form!, saveButton);
    expect(onSubmitted).toHaveBeenCalledWith("save");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    // 2. 首次发布触发确认弹窗，点击取消后关闭弹窗且不重提交
    const publishButton = screen.getByRole("button", { name: "确认并发布" });
    submitWithButton(form!, publishButton);

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText("确认首次发布到 demo-slug 吗？")).toBeInTheDocument();
    expect(onSubmitted).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.getByRole("alertdialog")).toHaveAttribute("data-closed");
    expect(requestSubmitSpy).not.toHaveBeenCalled();

    requestSubmitSpy.mockRestore();
  });

  test("确认后携带原 submitter 重提交，且放行下一次真实提交事件", () => {
    const onSubmitted = vi.fn();
    let capturedSubmitter: HTMLElement | null | undefined;
    const requestSubmitSpy = vi
      .spyOn(HTMLFormElement.prototype, "requestSubmit")
      .mockImplementation(function (this: HTMLFormElement, submitter?: HTMLElement | null) {
        capturedSubmitter = submitter;
        if (submitter instanceof HTMLButtonElement) {
          submitWithButton(this, submitter);
        }
      });

    render(<TestEditorForm onSubmitted={onSubmitted} />);

    const form = screen.getByLabelText("slug").closest("form")!;
    const publishButton = screen.getByRole("button", { name: "确认并发布" });
    submitWithButton(form, publishButton);

    fireEvent.click(screen.getByRole("button", { name: "确认并发布" }));

    expect(requestSubmitSpy).toHaveBeenCalledTimes(1);
    expect(capturedSubmitter).toBe(publishButton);
    expect(onSubmitted).toHaveBeenCalledWith("publish");
    expect(screen.getByRole("alertdialog")).toHaveAttribute("data-closed");

    requestSubmitSpy.mockRestore();
  });
});
