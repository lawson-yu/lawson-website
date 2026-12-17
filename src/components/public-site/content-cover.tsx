"use client";

import { useState } from "react";
import { DEFAULT_CARD_COVER_PATH, resolveMediaUrl } from "@/lib/media-url";
import { MediaImage } from "./media-image";
import styles from "./content-cover.module.scss";

export type ContentCoverProps = {
  /** 已在服务端通过 resolveMediaUrl 解析好的公开图片地址，或 null。 */
  coverSrc: string | null | undefined;
  title: string;
  category?: string | null;
  year: number;
  variant: "project" | "article";
  emphasis?: "hero" | "card";
  loading?: "eager" | "lazy";
  /** 封面实际渲染宽度提示，默认移动端整宽、桌面半宽。 */
  sizes?: string;
};

/**
 * 作品与文章列表/展示卡片共用的封面组件：缺省时展示默认抽象底纹与居中排印。
 */
export function ContentCover({
  coverSrc,
  title,
  category,
  year,
  variant,
  emphasis = "card",
  loading = "lazy",
  sizes = "(max-width: 767px) 100vw, 50vw",
}: ContentCoverProps) {
  const resolvedSrc = resolveMediaUrl(coverSrc);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (resolvedSrc && failedSrc !== resolvedSrc) {
    return (
      <span className={styles.root} data-cover-mode="image" aria-hidden="true">
        <MediaImage
          className={styles.image}
          src={resolvedSrc}
          sizes={sizes}
          loading={loading}
          onError={() => setFailedSrc(resolvedSrc)}
        />
      </span>
    );
  }

  const cleanCategory = category?.trim() || "";
  const metaText = cleanCategory ? `${cleanCategory} · ${year}` : String(year);

  return (
    <span
      className={styles.root}
      data-cover-mode="default"
      data-variant={variant}
      data-emphasis={emphasis}
      aria-hidden="true"
    >
      <MediaImage className={styles.image} src={DEFAULT_CARD_COVER_PATH} sizes={sizes} loading={loading} />
      <span className={styles.scrim} />
      <span className={styles.content}>
        <span className={styles.center}>
          <span className={styles.title}>{title}</span>
        </span>
        <span className={styles.foot}>{metaText}</span>
      </span>
    </span>
  );
}
