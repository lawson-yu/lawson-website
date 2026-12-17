"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import {
  analyzeMarkdownFolderImport,
  executeMarkdownFolderImport,
  normalizeImportFiles,
  selectRootMarkdownFile,
  type ImportFileEntry,
  type ImportLanguage,
  type ImportPreflightIssueReason,
  type ImportUploadFailure,
  type MarkdownFolderImportPlan,
} from "@/lib/markdown-folder-import";
import { uploadMediaFile, type MediaUploadScope } from "@/components/admin/media-uploader";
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
import { Button } from "@/components/ui/button";

type DroppedFileWithPath = File & { relativePath?: string };

async function readDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const allEntries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch.length) break;
    allEntries.push(...batch);
  }
  return allEntries;
}

async function collectFileSystemEntry(
  entry: FileSystemEntry,
  parentPath: string,
): Promise<Array<ImportFileEntry<File>>> {
  const nextPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    return [
      {
        relativePath: nextPath,
        name: file.name,
        size: file.size,
        type: file.type,
        file,
      },
    ];
  }

  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children = await readDirectoryEntries(reader);
    const nested = await Promise.all(
      children.map((child) => collectFileSystemEntry(child, nextPath)),
    );
    return nested.flat();
  }

  return [];
}

/**
 * 读取拖拽到编辑区的文件夹或文件，保留文件夹内相对路径。
 */
async function readDroppedImportFiles(
  dataTransfer: DataTransfer,
): Promise<Array<ImportFileEntry<File>>> {
  // 必须在任何 await 之前同步取出所有 Entry，否则浏览器会清空 DataTransferItemList。
  const items = Array.from(dataTransfer.items ?? []);
  const fsEntries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (fsEntries.length > 0) {
    const collected = await Promise.all(
      fsEntries.map((entry) => collectFileSystemEntry(entry, "")),
    );
    const flattened = collected.flat();
    return normalizeImportFiles(
      flattened.map((item) =>
        Object.assign(item.file, { relativePath: item.relativePath }) as DroppedFileWithPath,
      ),
    );
  }

  return normalizeImportFiles(Array.from(dataTransfer.files ?? []));
}

export type MarkdownImportSnapshot = {
  title: string;
  excerpt: string;
  slug: string;
  slugLocked: boolean;
  cover: string;
  language: string;
  body: string;
};

export type MarkdownImportPatch = {
  title?: string;
  excerpt?: string;
  slug?: string;
  language?: ImportLanguage;
  tags?: string[];
  coverKey?: string;
  body: string;
};

type ImportStatus =
  | { kind: "success"; text: string }
  | { kind: "error"; text: string; failures?: ImportUploadFailure[] };

export type MarkdownFolderImportController = {
  importing: boolean;
  isDragging: boolean;
  progress: { completed: number; total: number } | null;
  importFiles: (files: FileList | File[] | null) => Promise<void>;
  dragHandlers: {
    onDragOver: (event: DragEvent<HTMLElement>) => void;
    onDragLeave: (event: DragEvent<HTMLElement>) => void;
    onDrop: (event: DragEvent<HTMLElement>) => Promise<void>;
  };
  statusElement: ReactNode;
  dialogsElement: ReactNode;
};

/**
 * 管理 Markdown 文件夹导入的预检、覆盖确认、图片并发上传与结果回填编排。
 * 通过 `getSnapshot` 读取当前表单状态、通过 `onApplyImport` 输出结构化变更，不直接操作外部 DOM。
 */
export function useMarkdownFolderImport({
  scope,
  getSnapshot,
  onApplyImport,
  dialogClassName,
}: {
  scope: MediaUploadScope;
  getSnapshot: () => MarkdownImportSnapshot;
  onApplyImport: (patch: MarkdownImportPatch) => void;
  dialogClassName?: string;
}): MarkdownFolderImportController {
  const t = useTranslations("Admin");
  const importSessionActiveRef = useRef(false);
  const preflightTitleRef = useRef<HTMLHeadingElement>(null);
  const [importing, setImporting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    kind: "overwrite" | "preflight";
    plan: MarkdownFolderImportPlan<File>;
  } | null>(null);

  useLayoutEffect(() => {
    if (pendingConfirmation?.kind === "preflight") preflightTitleRef.current?.focus();
  }, [pendingConfirmation?.kind]);

  function finishImportSession() {
    importSessionActiveRef.current = false;
    setImporting(false);
    setProgress(null);
  }

  function beginImportSession() {
    if (importSessionActiveRef.current) return false;
    importSessionActiveRef.current = true;
    setImporting(true);
    setProgress(null);
    setStatus(null);
    return true;
  }

  function cancelImportSession() {
    setPendingConfirmation(null);
    finishImportSession();
  }

  function failImportSession(error: unknown) {
    setStatus({
      kind: "error",
      text: error instanceof Error ? error.message : t("importReadFailed"),
    });
    finishImportSession();
  }

  function formatIssueReason(reason: ImportPreflightIssueReason): string {
    switch (reason) {
      case "missing":
        return t("importIssueMissing");
      case "unsupported_format":
        return t("importIssueUnsupportedFormat");
      case "file_too_large":
        return t("importIssueTooLarge");
    }
  }

  async function runImport(plan: MarkdownFolderImportPlan<File>, skipIssuePaths: boolean) {
    const total = (plan.coverCandidate ? 1 : 0) + plan.bodyImagesToUpload.length;
    setProgress({ completed: 0, total });
    setStatus(null);

    try {
      const result = await executeMarkdownFolderImport({
        plan,
        skipIssuePaths,
        uploadImage: (file, kind) =>
          uploadMediaFile(
            file,
            kind,
            kind === "cover" ? t("coverUploadFailed") : t("bodyImageUploadFailed"),
            scope,
          ),
        onProgress: (completed, nextTotal) => {
          setProgress({ completed, total: nextTotal });
        },
      });

      const patch: MarkdownImportPatch = {
        body: result.body,
      };
      if (result.extractedTitle) patch.title = result.extractedTitle;
      if (result.extractedExcerpt) patch.excerpt = result.extractedExcerpt;
      if (result.extractedSlug) patch.slug = result.extractedSlug;
      if (result.extractedLanguage) patch.language = result.extractedLanguage;
      if (result.extractedTags.length > 0) patch.tags = result.extractedTags;
      if (result.coverKey) patch.coverKey = result.coverKey;
      onApplyImport(patch);

      if (result.failedUploads.length > 0) {
        setStatus({
          kind: "error",
          text: t("importPartialFailed", {
            fileName: result.markdownFileName,
            succeeded: result.totalUploaded,
            failed: result.failedUploads.length,
          }),
          failures: result.failedUploads,
        });
      } else {
        setStatus({
          kind: "success",
          text: t("importCompleted", {
            fileName: result.markdownFileName,
            count: result.totalUploaded,
          }),
        });
      }
    } catch (error) {
      setStatus({
        kind: "error",
        text: error instanceof Error ? error.message : t("importReadFailed"),
      });
    } finally {
      finishImportSession();
    }
  }

  function advanceAfterOverwriteCheck(plan: MarkdownFolderImportPlan<File>) {
    if (plan.issues.length > 0) {
      setPendingConfirmation({ kind: "preflight", plan });
      return;
    }
    void runImport(plan, false);
  }

  async function processEntries(entries: Array<ImportFileEntry<File>>) {
    if (!importSessionActiveRef.current) return;
    if (!entries.length) {
      finishImportSession();
      return;
    }

    try {
      const selection = selectRootMarkdownFile(entries);
      if (!selection.ok) {
        setStatus({ kind: "error", text: t("importNoMarkdownInRoot") });
        finishImportSession();
        return;
      }

      const markdown = await selection.entry.file.text();

      const snapshot = getSnapshot();
      const plan = analyzeMarkdownFolderImport({
        markdown,
        markdownFileName: selection.entry.name,
        files: entries,
        currentTitle: snapshot.title,
        currentCover: snapshot.cover,
        currentExcerpt: snapshot.excerpt,
        currentSlug: snapshot.slug,
        slugLocked: snapshot.slugLocked,
        currentLanguage: snapshot.language,
      });

      if (snapshot.body.trim()) {
        setPendingConfirmation({ kind: "overwrite", plan });
        return;
      }

      advanceAfterOverwriteCheck(plan);
    } catch {
      failImportSession(t("importReadFailed"));
    }
  }

  async function importFiles(files: FileList | File[] | null) {
    const list = files ? Array.from(files) : [];
    if (!list.length || !beginImportSession()) return;
    try {
      await processEntries(normalizeImportFiles(list));
    } catch (error) {
      failImportSession(error);
    }
  }

  function onDragOver(event: DragEvent<HTMLElement>) {
    if (importing) return;
    if (Array.from(event.dataTransfer.types ?? []).includes("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!isDragging) setIsDragging(true);
    }
  }

  function onDragLeave(event: DragEvent<HTMLElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDragging(false);
  }

  async function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (!beginImportSession()) return;
    try {
      const entries = await readDroppedImportFiles(event.dataTransfer);
      await processEntries(entries);
    } catch (error) {
      failImportSession(error);
    }
  }

  const statusElement = (
    <>
      {importing && (
        <p className="media-field__status" role="status" aria-live="polite">
          {progress && progress.total > 0
            ? t("importingMarkdownProgress", {
                completed: progress.completed,
                total: progress.total,
              })
            : t("importingMarkdownPreparing")}
        </p>
      )}
      {status && (
        <div
          className="media-field__status"
          role={status.kind === "error" ? "alert" : "status"}
          data-kind={status.kind}
        >
          <p>{status.text}</p>
          {status.kind === "error" && status.failures && status.failures.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {status.failures.map((failure) => (
                <li key={`${failure.kind}:${failure.relativePath}`}>
                  {failure.fileName}: {failure.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );

  const dialogsElement = (
    <AlertDialog
      open={Boolean(pendingConfirmation)}
      onOpenChange={(open) => {
        if (!open) cancelImportSession();
      }}
    >
      <AlertDialogContent className={dialogClassName}>
        <AlertDialogHeader>
          {pendingConfirmation?.kind === "overwrite" ? (
            <>
              <AlertDialogTitle>{t("importOverwriteTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("importOverwriteDescription", {
                  fileName: pendingConfirmation.plan.markdownFileName,
                })}
              </AlertDialogDescription>
            </>
          ) : pendingConfirmation?.kind === "preflight" ? (
            <>
              <AlertDialogTitle ref={preflightTitleRef} tabIndex={-1}>
                {t("importPreflightTitle", {
                  count: pendingConfirmation.plan.issues.length,
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>{t("importPreflightDescription")}</AlertDialogDescription>
            </>
          ) : null}
        </AlertDialogHeader>
        {pendingConfirmation?.kind === "preflight" && (
          <ul className="max-h-52 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
            {pendingConfirmation.plan.issues.map((issue) => (
              <li key={issue.relativePath}>
                <span className="font-medium">{issue.fileName}</span>
                {" — "}
                <span>{formatIssueReason(issue.reason)}</span>
              </li>
            ))}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancelAction")}</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            onClick={() => {
              const confirmation = pendingConfirmation;
              setPendingConfirmation(null);
              if (!confirmation) return;
              if (confirmation.kind === "overwrite") {
                advanceAfterOverwriteCheck(confirmation.plan);
              } else {
                void runImport(confirmation.plan, true);
              }
            }}
          >
            {pendingConfirmation?.kind === "overwrite"
              ? t("importOverwriteConfirm")
              : t("importPreflightSkipAndContinue")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    importing,
    isDragging,
    progress,
    importFiles,
    dragHandlers: { onDragOver, onDragLeave, onDrop },
    statusElement,
    dialogsElement,
  };
}

/**
 * Markdown 文件夹与单文件导入触发按钮组。
 */
export function MarkdownFolderImportButton({
  importing,
  progress,
  onSelectFiles,
}: {
  importing: boolean;
  progress: { completed: number; total: number } | null;
  onSelectFiles: (files: File[] | null) => Promise<void>;
}) {
  const t = useTranslations("Admin");
  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputProps = {
    webkitdirectory: "",
  } as InputHTMLAttributes<HTMLInputElement>;

  async function handleChange(event: ChangeEvent<HTMLInputElement>) {
    // 浏览器的 input.files 是实时 FileList；必须在清空 value 之前拷贝成数组，否则文件列表会被清空。
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    await onSelectFiles(files);
  }

  return (
    <>
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...directoryInputProps}
        onChange={handleChange}
        hidden
        aria-label={t("selectMarkdownFolder")}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.markdown,text/markdown"
        onChange={handleChange}
        hidden
        aria-label={t("selectMarkdownFile")}
      />
      <Button
        type="button"
        variant="outline"
        onClick={() => folderInputRef.current?.click()}
        disabled={importing}
      >
        {importing && progress && progress.total > 0
          ? t("importingMarkdownProgress", {
              completed: progress.completed,
              total: progress.total,
            })
          : t("importMarkdownFolder")}
      </Button>
      <Button
        type="button"
        variant="outline"
        onClick={() => fileInputRef.current?.click()}
        disabled={importing}
      >
        {t("importMarkdownFile")}
      </Button>
    </>
  );
}
