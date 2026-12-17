import Image from "next/image";
import type { SyntheticEvent } from "react";
import { isOptimizableImageSrc, parseOptimizableHosts } from "@/lib/image-optimization";

const OPTIMIZABLE_HOSTS = parseOptimizableHosts(process.env.NEXT_PUBLIC_OPTIMIZABLE_IMAGE_HOSTS);

/**
 * 铺满父容器的封面图。可优化的地址走 Next 图片优化器（AVIF/WebP + 响应式尺寸），
 * 其余地址回退为原生 img。父容器需为 position: relative。
 */
export function MediaImage({
  src,
  alt = "",
  sizes,
  className,
  priority = false,
  loading,
  onError,
}: {
  src: string;
  alt?: string;
  sizes: string;
  className?: string;
  priority?: boolean;
  loading?: "eager" | "lazy";
  onError?: (event: SyntheticEvent<HTMLImageElement>) => void;
}) {
  if (isOptimizableImageSrc(src, OPTIMIZABLE_HOSTS)) {
    return (
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        className={className}
        priority={priority}
        loading={priority ? undefined : loading}
        onError={onError}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- 未配置优化主机的地址保持原样输出。
    <img
      src={src}
      alt={alt}
      className={className}
      loading={priority ? "eager" : loading}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
      onError={onError}
    />
  );
}
