"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ReadingMarkdown, type ReadingMarkdownVariant } from "@/components/public-site/reading-markdown";
import { MarkdownFolderImportButton, type MarkdownFolderImportController } from "@/components/admin/markdown-folder-import";
import { MarkdownImageButton, type MediaUploadScope } from "@/components/admin/media-uploader";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

function insertSnippetIntoMarkdown(
  value: string,
  snippet: string,
  selectionStart: number,
  selectionEnd: number,
): { nextValue: string; nextCursor: number } {
  const prefix = selectionStart > 0 && !value.slice(0, selectionStart).endsWith("\n") ? "\n\n" : "";
  const suffix =
    selectionEnd < value.length && !value.slice(selectionEnd).startsWith("\n") ? "\n\n" : "\n";
  const insertion = `${prefix}${snippet}${suffix}`;
  return {
    nextValue: `${value.slice(0, selectionStart)}${insertion}${value.slice(selectionEnd)}`,
    nextCursor: selectionStart + insertion.length,
  };
}

/**
 * 后台 Markdown 正文实时预览面板。
 */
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

/**
 * 后台文章与作品共用的 Markdown 正文编辑字段：
 * 整合正文工具栏、单图插图、文件夹导入入口、拖拽导入区、受控 Textarea 与实时预览切换。
 */
export function MarkdownBodyField({
  id,
  name,
  label,
  scope,
  previewVariant,
  value,
  onChange,
  lang = "zh",
  mediaBaseUrl,
  folderImport,
  className,
  textareaClassName,
  rows,
  spellCheck,
}: {
  id: string;
  name: string;
  label: string;
  scope: MediaUploadScope;
  previewVariant: ReadingMarkdownVariant;
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  mediaBaseUrl?: string;
  folderImport: MarkdownFolderImportController;
  className?: string;
  textareaClassName?: string;
  rows?: number;
  spellCheck?: boolean;
}) {
  const t = useTranslations("Admin");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  function handleInsertImage(snippet: string) {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? start;
    const { nextValue, nextCursor } = insertSnippetIntoMarkdown(value, snippet, start, end);
    onChange(nextValue);
    requestAnimationFrame(() => {
      const current = textareaRef.current;
      if (!current) return;
      current.focus();
      current.setSelectionRange(nextCursor, nextCursor);
    });
  }

  return (
    <div
      className={[
        className,
        folderImport.isDragging && "rounded-lg ring-2 ring-ring ring-offset-2",
      ]
        .filter(Boolean)
        .join(" ")}
      {...folderImport.dragHandlers}
    >
      <div className="article-editor__label-row">
        <label htmlFor={id}>{label}</label>
        <div className="media-toolbar">
          <MarkdownImageButton
            onInsertImage={handleInsertImage}
            scope={scope}
            disabled={folderImport.importing || previewOpen}
          />
          <MarkdownFolderImportButton
            importing={folderImport.importing}
            progress={folderImport.progress}
            onSelectFiles={folderImport.importFiles}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => setPreviewOpen((open) => !open)}
            aria-pressed={previewOpen}
            disabled={folderImport.importing}
          >
            {previewOpen ? t("backToEdit") : t("previewMarkdown")}
          </Button>
        </div>
      </div>
      {folderImport.statusElement}
      <Textarea
        ref={textareaRef}
        id={id}
        name={name}
        className={textareaClassName}
        rows={rows}
        spellCheck={spellCheck}
        hidden={previewOpen}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {previewOpen && (
        <MarkdownPreviewPane
          markdown={value}
          variant={previewVariant}
          lang={lang || "zh"}
          mediaBaseUrl={mediaBaseUrl}
        />
      )}
      <p className="media-field__help">{t("importDropHint")}</p>
      {folderImport.dialogsElement}
    </div>
  );
}
