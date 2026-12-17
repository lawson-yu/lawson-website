"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import { resolveMediaUrl } from "@/lib/media-url";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type MediaUploadScope = "articles" | "projects";

type UploadResponse = {
  key?: string;
  url?: string;
  error?: string;
};

/**
 * 上传单张媒体文件到后台媒体接口，供封面上传、正文插图与文件夹导入共用。
 */
export async function uploadMediaFile(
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

/**
 * 封面图片字段，支持受控（`value` / `onValueChange`）与非受控（`initialValue`）两种用法。
 */
export function CoverImageField({
  id,
  name,
  label,
  value,
  onValueChange,
  initialValue = "",
  helpText,
  mediaBaseUrl,
  scope,
}: {
  id: string;
  name: string;
  label?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  initialValue?: string;
  helpText?: string;
  mediaBaseUrl?: string;
  scope?: MediaUploadScope;
}) {
  const t = useTranslations("Admin");
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(initialValue);
  const currentValue = isControlled ? value : internalValue;
  const [uploadedPreview, setUploadedPreview] = useState<{ key: string; url: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previewUrl =
    uploadedPreview && uploadedPreview.key === currentValue
      ? uploadedPreview.url
      : resolveMediaUrl(currentValue, { mediaBaseUrl });

  function commitValue(next: string) {
    if (!isControlled) {
      setInternalValue(next);
    }
    onValueChange?.(next);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(true);
    setStatus(null);
    try {
      const uploaded = await uploadMediaFile(file, "cover", t("coverUploadFailed"), scope);
      setUploadedPreview(uploaded);
      commitValue(uploaded.key);
      setStatus({ kind: "success", text: t("coverUploaded") });
    } catch (error) {
      setStatus({
        kind: "error",
        text: error instanceof Error ? error.message : t("coverUploadFailed"),
      });
    } finally {
      setUploading(false);
    }
  }

  function handleKeyChange(event: ChangeEvent<HTMLInputElement>) {
    setUploadedPreview(null);
    commitValue(event.target.value);
  }

  function handleClear() {
    setUploadedPreview(null);
    commitValue("");
    setStatus({ kind: "success", text: t("coverCleared") });
  }

  return (
    <div className="media-field">
      <label htmlFor={id}>{label ?? t("coverImage")}</label>
      <div className="media-field__controls">
        <Input
          id={id}
          name={name}
          value={currentValue}
          onChange={handleKeyChange}
          placeholder="media/2026/11/cover.jpg"
          autoComplete="off"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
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
        {currentValue && (
          <Button type="button" variant="outline" onClick={handleClear} disabled={uploading}>
            {t("clearCover")}
          </Button>
        )}
      </div>
      <p className="media-field__help">{helpText ?? t("coverImageHelp")}</p>
      {uploading && (
        <p role="status" aria-live="polite">
          {t("uploading")}
        </p>
      )}
      {status && (
        <p
          className="media-field__status"
          role={status.kind === "error" ? "alert" : "status"}
          data-kind={status.kind}
        >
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

/**
 * 正文单图上传按钮：上传后将生成的 Markdown 图片片段交给上层插入正文。
 */
export function MarkdownImageButton({
  onInsertImage,
  scope,
  disabled = false,
}: {
  onInsertImage: (snippet: string) => void;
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
      const alt =
        file.name.replace(/\.[^.]+$/, "").replace(/[[\]]/g, "").trim() ||
        t("defaultIllustrationAlt");
      onInsertImage(`![${alt}](${uploaded.key})`);
      setStatus({ kind: "success", text: t("insertedBodyImage", { key: uploaded.key }) });
    } catch (error) {
      setStatus({
        kind: "error",
        text: error instanceof Error ? error.message : t("bodyImageUploadFailed"),
      });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="media-toolbar">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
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
      {uploading && (
        <span role="status" aria-live="polite">
          {t("uploading")}
        </span>
      )}
      {status && (
        <span
          className="media-field__status"
          role={status.kind === "error" ? "alert" : "status"}
          data-kind={status.kind}
        >
          {status.text}
        </span>
      )}
    </div>
  );
}
