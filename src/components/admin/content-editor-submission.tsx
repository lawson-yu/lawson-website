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
import type { ContentConfirmationDecision } from "./content-editor-confirmation";

export type PendingContentConfirmation = {
  title: string;
  message: string;
  confirmLabel: string;
  form: HTMLFormElement;
  submitter?: HTMLButtonElement;
};

type RequestConfirmationOptions = {
  decision: ContentConfirmationDecision;
  title: string;
  confirmLabel: string;
  submitter?: HTMLButtonElement;
};

/**
 * 统一管理文章与作品编辑器的二次确认拦截与确认后重提交。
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
