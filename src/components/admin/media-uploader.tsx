"use client";

import {
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type InputHTMLAttributes,
  type Ref,
  type RefObject,
} from "react";
import { useTranslations } from "next-intl";
import {
  analyzeMarkdownFolderImport,
  executeMarkdownFolderImport,
  isAutoDraftSlug,
  normalizeImportFiles,
  selectRootMarkdownFile,
  type ImportFileEntry,
  type ImportLanguage,
  type ImportPreflightIssueReason,
  type ImportUploadFailure,
  type MarkdownFolderImportPlan,
} from "@/lib/markdown-folder-import";
import { resolveMediaUrl } from "@/lib/media-url";
import { ReadingMarkdown, type ReadingMarkdownVariant } from "@/components/public-site/reading-markdown";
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
import { Input } from "@/components/ui/input";

export type MediaUploadScope = "articles" | "projects";

export type CoverImageFieldHandle = {
  getValue: () => string;
  setCover: (key: string, url?: string) => void;
};

type UploadResponse = {
  key?: string;
  url?: string;
  error?: string;
};

async function uploadMediaFile(
  file: File,
  kind: "cover" | "body",
  fallbackError: string,
  scope?: MediaUploadScope,
): Promise<{ key: string; url: string }> {
  const formData = new FormData();
  formData.set("kind", kind);
  if (scope) {
    formData.set("scope", scope);
  }
  formData.set("file", file);

  const response = await fetch("/api/admin/media", {
    method: "POST",
    body: formData,
  });
  const payload = (await response.json().catch(() => ({}))) as UploadResponse;
  if (!response.ok || !payload.key || !payload.url) {
    throw new Error(payload.error || fallbackError);
  }
  return { key: payload.key, url: payload.url };
}

export function CoverImageField({
  id,
  name,
  label,
  initialValue = "",
  helpText,
  mediaBaseUrl,
  scope,
  ref,
}: {
  id: string;
  name: string;
  label?: string;
  initialValue?: string;
  helpText?: string;
  mediaBaseUrl?: string;
  scope?: MediaUploadScope;
  ref?: Ref<CoverImageFieldHandle>;
}) {
  const t = useTranslations("Admin");
  const [value, setValue] = useState(initialValue);
  const [previewUrl, setPreviewUrl] = useState<string | null>(() =>
    resolveMediaUrl(initialValue, { mediaBaseUrl }),
  );
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useImperativeHandle(
    ref,
    () => ({
      getValue: () => value,
      setCover: (key: string, url?: string) => {
        setValue(key);
        setPreviewUrl(url || resolveMediaUrl(key, { mediaBaseUrl }));
        setStatus({ kind: "success", text: t("coverUploaded") });
      },
    }),
    [mediaBaseUrl, t, value],
  );

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(true);
    setStatus(null);
    try {
      const uploaded = await uploadMediaFile(file, "cover", t("coverUploadFailed"), scope);
      setValue(uploaded.key);
      setPreviewUrl(uploaded.url);
      setStatus({ kind: "success", text: t("coverUploaded") });
    } catch (error) {
      setStatus({ kind: "error", text: error instanceof Error ? error.message : t("coverUploadFailed") });
    } finally {
      setUploading(false);
    }
  }

  function handleKeyChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.value;
    setValue(next);
    setPreviewUrl(resolveMediaUrl(next, { mediaBaseUrl }));
  }

  function handleClear() {
    setValue("");
    setPreviewUrl(null);
    setStatus({ kind: "success", text: t("coverCleared") });
  }

  return (
    <div className="media-field">
      <label htmlFor={id}>{label ?? t("coverImage")}</label>
      <div className="media-field__controls">
        <Input
          id={id}
          name={name}
          value={value}
          onChange={handleKeyChange}
          placeholder="media/2026/11/cover.jpg"
          autoComplete="off"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          onChange={handleFileChange}
          hidden
          aria-label={t("selectCoverFile")}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
        >
          {uploading ? t("uploading") : t("uploadCover")}
        </Button>
        {value && (
          <Button type="button" variant="outline" onClick={handleClear} disabled={uploading}>
            {t("clearCover")}
          </Button>
        )}
      </div>
      <p className="media-field__help">{helpText ?? t("coverImageHelp")}</p>
      {uploading && <p role="status" aria-live="polite">{t("uploading")}</p>}
      {status && (
        <p className="media-field__status" role={status.kind === "error" ? "alert" : "status"} data-kind={status.kind}>
          {status.text}
        </p>
      )}
      {previewUrl && (
        <div className="media-field__preview">
          <img src={previewUrl} alt={t("coverPreview")} />
        </div>
      )}
    </div>
  );
}

export function MarkdownImageButton({
  textareaRef,
  scope,
  disabled = false,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  scope?: MediaUploadScope;
  disabled?: boolean;
}) {
  const t = useTranslations("Admin");
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(true);
    setStatus(null);
    try {
      const uploaded = await uploadMediaFile(file, "body", t("bodyImageUploadFailed"), scope);
      const alt = file.name.replace(/\.[^.]+$/, "").replace(/[[\]]/g, "").trim() || t("defaultIllustrationAlt");
      const snippet = `![${alt}](${uploaded.key})`;
      const textarea = textareaRef.current;
      if (textarea) {
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? start;
        const prefix = start > 0 && !textarea.value.slice(0, start).endsWith("\n") ? "\n\n" : "";
        const suffix = end < textarea.value.length && !textarea.value.slice(end).startsWith("\n") ? "\n\n" : "\n";
        const insertion = `${prefix}${snippet}${suffix}`;
        textarea.setRangeText(insertion, start, end, "end");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        textarea.focus();
      }
      setStatus({ kind: "success", text: t("insertedBodyImage", { key: uploaded.key }) });
    } catch (error) {
      setStatus({ kind: "error", text: error instanceof Error ? error.message : t("bodyImageUploadFailed") });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="media-toolbar">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        onChange={handleFileChange}
        hidden
        aria-label={t("selectBodyImageFile")}
      />
      <Button
        type="button"
        variant="outline"
        onClick={() => fileInputRef.current?.click()}
        disabled={uploading || disabled}
      >
        {uploading ? t("uploading") : t("insertBodyImage")}
      </Button>
      {uploading && <span role="status" aria-live="polite">{t("uploading")}</span>}
      {status && (
        <span className="media-field__status" role={status.kind === "error" ? "alert" : "status"} data-kind={status.kind}>
          {status.text}
        </span>
      )}
    </div>
  );
}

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
    return [{
      relativePath: nextPath,
      name: file.name,
      size: file.size,
      type: file.type,
      file,
    }];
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
export async function readDroppedImportFiles(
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
      flattened.map((item) => Object.assign(item.file, { relativePath: item.relativePath }) as DroppedFileWithPath),
    );
  }

  return normalizeImportFiles(Array.from(dataTransfer.files ?? []));
}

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
  statusElement: React.ReactNode;
  dialogsElement: React.ReactNode;
};

export function useMarkdownFolderImport({
  scope,
  titleRef,
  excerptRef,
  slugRef,
  coverRef,
  bodyRef,
  getCurrentLanguage,
  onApplyLanguage,
  onApplyTags,
  onBodyUpdated,
  dialogClassName,
}: {
  scope: MediaUploadScope;
  titleRef: RefObject<HTMLInputElement | null>;
  excerptRef?: RefObject<HTMLTextAreaElement | null>;
  slugRef?: RefObject<HTMLInputElement | null>;
  coverRef: RefObject<CoverImageFieldHandle | null>;
  bodyRef: RefObject<HTMLTextAreaElement | null>;
  getCurrentLanguage?: () => string;
  onApplyLanguage?: (language: ImportLanguage) => void;
  onApplyTags?: (tagNames: string[]) => void;
  onBodyUpdated?: (body: string) => void;
  dialogClassName?: string;
}): MarkdownFolderImportController {
  const t = useTranslations("Admin");
  const [importing, setImporting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [pendingOverwritePlan, setPendingOverwritePlan] =
    useState<MarkdownFolderImportPlan<File> | null>(null);
  const [pendingPreflightPlan, setPendingPreflightPlan] =
    useState<MarkdownFolderImportPlan<File> | null>(null);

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
    setImporting(true);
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

      if (result.extractedTitle && titleRef.current && !titleRef.current.value.trim()) {
        titleRef.current.value = result.extractedTitle;
        titleRef.current.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (result.extractedExcerpt && excerptRef?.current && !excerptRef.current.value.trim()) {
        excerptRef.current.value = result.extractedExcerpt;
        excerptRef.current.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (
        result.extractedSlug &&
        slugRef?.current &&
        !slugRef.current.readOnly &&
        (!slugRef.current.value.trim() || isAutoDraftSlug(slugRef.current.value))
      ) {
        slugRef.current.value = result.extractedSlug;
        slugRef.current.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (result.extractedLanguage && onApplyLanguage && !(getCurrentLanguage?.().trim())) {
        onApplyLanguage(result.extractedLanguage);
      }
      if (result.extractedTags.length > 0 && onApplyTags) {
        onApplyTags(result.extractedTags);
      }
      if (result.coverKey && coverRef.current) {
        coverRef.current.setCover(result.coverKey, result.coverUrl ?? undefined);
      }
      if (bodyRef.current) {
        bodyRef.current.value = result.body;
        bodyRef.current.dispatchEvent(new Event("input", { bubbles: true }));
      }
      onBodyUpdated?.(result.body);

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
      setImporting(false);
      setProgress(null);
    }
  }

  function advanceAfterOverwriteCheck(plan: MarkdownFolderImportPlan<File>) {
    if (plan.issues.length > 0) {
      setPendingPreflightPlan(plan);
      return;
    }
    void runImport(plan, false);
  }

  async function processEntries(entries: Array<ImportFileEntry<File>>) {
    if (importing || !entries.length) return;
    setStatus(null);

    const selection = selectRootMarkdownFile(entries);
    if (!selection.ok) {
      setStatus({ kind: "error", text: t("importNoMarkdownInRoot") });
      return;
    }

    let markdown = "";
    try {
      markdown = await selection.entry.file.text();
    } catch {
      setStatus({ kind: "error", text: t("importReadFailed") });
      return;
    }

    const plan = analyzeMarkdownFolderImport({
      markdown,
      markdownFileName: selection.entry.name,
      files: entries,
      currentTitle: titleRef.current?.value ?? "",
      currentCover: coverRef.current?.getValue() ?? "",
      currentExcerpt: excerptRef?.current?.value ?? "",
      currentSlug: slugRef?.current?.value ?? "",
      slugLocked: Boolean(slugRef?.current?.readOnly),
      currentLanguage: getCurrentLanguage?.() ?? "",
    });

    if (bodyRef.current?.value.trim()) {
      setPendingOverwritePlan(plan);
      return;
    }

    advanceAfterOverwriteCheck(plan);
  }

  async function importFiles(files: FileList | File[] | null) {
    const list = files ? Array.from(files) : [];
    if (!list.length) return;
    await processEntries(normalizeImportFiles(list));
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
    if (importing) return;
    const entries = await readDroppedImportFiles(event.dataTransfer);
    await processEntries(entries);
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
    <>
      <AlertDialog
        open={Boolean(pendingOverwritePlan)}
        onOpenChange={(open) => {
          if (!open) setPendingOverwritePlan(null);
        }}
      >
        <AlertDialogContent className={dialogClassName}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("importOverwriteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("importOverwriteDescription", {
                fileName: pendingOverwritePlan?.markdownFileName ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancelAction")}</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              onClick={() => {
                const plan = pendingOverwritePlan;
                setPendingOverwritePlan(null);
                if (plan) advanceAfterOverwriteCheck(plan);
              }}
            >
              {t("importOverwriteConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingPreflightPlan)}
        onOpenChange={(open) => {
          if (!open) setPendingPreflightPlan(null);
        }}
      >
        <AlertDialogContent className={dialogClassName}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("importPreflightTitle", {
                count: pendingPreflightPlan?.issues.length ?? 0,
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("importPreflightDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingPreflightPlan && (
            <ul className="max-h-52 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
              {pendingPreflightPlan.issues.map((issue) => (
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
                const plan = pendingPreflightPlan;
                setPendingPreflightPlan(null);
                if (plan) void runImport(plan, true);
              }}
            >
              {t("importPreflightSkipAndContinue")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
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

export function MarkdownPreviewPane({
  markdown,
  variant,
  lang = "zh",
  mediaBaseUrl,
}: {
  markdown: string;
  variant: ReadingMarkdownVariant;
  lang?: string;
  mediaBaseUrl?: string;
}) {
  const t = useTranslations("Admin");
  const tReading = useTranslations("Reading");
  const trimmed = markdown.trim();

  return (
    <div
      className="admin-markdown-preview"
      role="region"
      lang={lang || "zh"}
      aria-label={t("previewMarkdown")}
    >
      {trimmed ? (
        <ReadingMarkdown
          markdown={markdown}
          variant={variant}
          uiLabels={{
            codeCopy: tReading("codeCopy"),
            codeCopied: tReading("codeCopied"),
            codeScrollLabel: tReading("codeScrollLabel"),
            imageZoom: tReading("imageZoom"),
            imageZoomWithAltTemplate: tReading("imageZoomWithAlt", { alt: "{alt}" }),
            lightboxClose: tReading("lightboxClose"),
            lightboxPrevious: tReading("lightboxPrevious"),
            lightboxNext: tReading("lightboxNext"),
            lightboxZoomIn: tReading("lightboxZoomIn"),
            lightboxZoomOut: tReading("lightboxZoomOut"),
          }}
          mediaBaseUrl={mediaBaseUrl}
        />
      ) : (
        <p className="admin-markdown-preview__empty">{t("previewMarkdownEmpty")}</p>
      )}
    </div>
  );
}
