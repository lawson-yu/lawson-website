"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export type ContentSubmitIntent = "save" | "publish" | "withdraw";

export type ContentConfirmationReason =
  | "update-published"
  | "first-publish-freeze-slug"
  | "republish"
  | "withdraw";

export type ContentConfirmationMessages = {
  updatePublished: string;
  firstPublish: (slug: string) => string;
  republish: (slug: string) => string;
  withdraw: string;
};

export type ContentConfirmationInput = {
  intent: ContentSubmitIntent;
  isPublished: boolean;
  slugIsFixed: boolean;
  currentSlug?: string | null;
  savedSlug?: string | null;
  fallbackSlug?: string;
  messages: ContentConfirmationMessages;
};

export type ContentConfirmationDecision =
  | { required: false }
  | {
      required: true;
      reason: ContentConfirmationReason;
      message: string;
      slug: string;
    };

/**
 * 判断表单提交按钮值是否为受支持的内容编辑意图。
 */
export function isContentSubmitIntent(value: string): value is ContentSubmitIntent {
  return value === "save" || value === "publish" || value === "withdraw";
}

/**
 * 解析用于确认提示的有效 slug：优先使用当前输入值，其次回退到已保存值与占位符。
 */
export function resolveEffectiveSlug(
  currentSlug?: string | null,
  savedSlug?: string | null,
  fallback = "…",
): string {
  const current = currentSlug?.trim();
  if (current) return current;
  const saved = savedSlug?.trim();
  if (saved) return saved;
  return fallback;
}

/**
 * 统一判定文章与作品编辑器提交前是否需要二次确认：
 * - 保存已发布内容：提示立即更新公开页面；
 * - 首次发布（slug 尚未冻结）：提示冻结 slug 并确认发布地址；
 * - 重新发布（slug 已冻结）：提示恢复原地址与首次发布时间；
 * - 撤下公开内容：提示从公开入口移除。
 */
export function resolveContentSubmitConfirmation(
  input: ContentConfirmationInput,
): ContentConfirmationDecision {
  const fallback = input.fallbackSlug ?? "…";

  if (input.intent === "save") {
    if (!input.isPublished) return { required: false };
    return {
      required: true,
      reason: "update-published",
      message: input.messages.updatePublished,
      slug: resolveEffectiveSlug(input.savedSlug, input.currentSlug, fallback),
    };
  }

  if (input.intent === "publish") {
    if (!input.slugIsFixed) {
      const slug = resolveEffectiveSlug(input.currentSlug, input.savedSlug, fallback);
      return {
        required: true,
        reason: "first-publish-freeze-slug",
        message: input.messages.firstPublish(slug),
        slug,
      };
    }

    const slug = resolveEffectiveSlug(input.savedSlug, input.currentSlug, fallback);
    return {
      required: true,
      reason: "republish",
      message: input.messages.republish(slug),
      slug,
    };
  }

  return {
    required: true,
    reason: "withdraw",
    message: input.messages.withdraw,
    slug: resolveEffectiveSlug(input.savedSlug, input.currentSlug, fallback),
  };
}

export type PendingContentConfirmation = {
  title: string;
  message: string;
  confirmLabel: string;
  form: HTMLFormElement;
  submitter: HTMLButtonElement;
};

type RequestConfirmationOptions = {
  decision: ContentConfirmationDecision;
  title: string;
  confirmLabel: string;
  submitter: HTMLButtonElement;
};

/**
 * 统一管理文章与作品编辑器的二次确认拦截与确认后按原提交按钮重提交。
 */
export function useContentEditorSubmission() {
  const [confirmation, setConfirmation] = useState<PendingContentConfirmation | null>(null);
  const confirmedRef = useRef(false);

  function requestConfirmation(
    event: FormEvent<HTMLFormElement>,
    options: RequestConfirmationOptions,
  ): boolean {
    if (!options.decision.required) {
      confirmedRef.current = false;
      return true;
    }

    if (confirmedRef.current) {
      confirmedRef.current = false;
      return true;
    }

    event.preventDefault();
    setConfirmation({
      title: options.title,
      message: options.decision.message,
      confirmLabel: options.confirmLabel,
      form: event.currentTarget,
      submitter: options.submitter,
    });
    return false;
  }

  function confirmPendingSubmission() {
    const pending = confirmation;
    setConfirmation(null);
    if (!pending) return;
    confirmedRef.current = true;
    pending.form.requestSubmit(pending.submitter);
  }

  function cancelConfirmation() {
    setConfirmation(null);
  }

  return {
    confirmation,
    requestConfirmation,
    confirmPendingSubmission,
    cancelConfirmation,
  };
}

export function ContentEditorConfirmDialog({
  confirmation,
  cancelLabel,
  contentClassName,
  onCancel,
  onConfirm,
}: {
  confirmation: PendingContentConfirmation | null;
  cancelLabel: string;
  contentClassName?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={Boolean(confirmation)} onOpenChange={(open) => { if (!open) onCancel(); }}>
      <AlertDialogContent className={contentClassName}>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirmation?.title}</AlertDialogTitle>
          <AlertDialogDescription>{confirmation?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction type="button" onClick={onConfirm}>
            {confirmation?.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
