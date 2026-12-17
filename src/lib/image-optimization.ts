// 决定封面图是否交给 Next 图片优化器处理（客户端与服务端共用）。

/** 构建期把可优化的远程媒体主机名写入 NEXT_PUBLIC_OPTIMIZABLE_IMAGE_HOSTS，逗号分隔。 */
export function parseOptimizableHosts(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

/** 从媒体基址配置中提取主机名；无法解析的值被忽略。 */
export function mediaHostsFromBaseUrls(baseUrls: readonly (string | undefined)[]): string[] {
  const hosts = new Set<string>();
  for (const value of baseUrls) {
    const trimmed = value?.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (url.protocol === "https:") hosts.add(url.host.toLowerCase());
    } catch {
      // 忽略非法配置，对应图片保持原样输出（仅 https 主机进入优化器白名单）。
    }
  }
  return [...hosts];
}

/**
 * 站内 `/images/*` 静态资源与已配置主机上的远程图片可以优化；
 * 其余地址（如 `/uploads/*` 动态路由、未配置主机）保持原样，避免优化器拒绝请求。
 */
export function isOptimizableImageSrc(src: string, hosts: readonly string[]): boolean {
  if (src.startsWith("/")) return src.startsWith("/images/") && !src.includes("?");
  try {
    const url = new URL(src);
    return url.protocol === "https:" && hosts.includes(url.host.toLowerCase());
  } catch {
    return false;
  }
}
