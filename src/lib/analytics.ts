export const MAX_ANALYTICS_SEARCH_QUERY_LENGTH = 80;

declare global {
  interface Window {
    umami?: {
      track?: (
        eventName: string,
        eventData?: Record<string, string | number | boolean>,
      ) => unknown;
    };
  }
}

/**
 * 清洗并校验用于访问分析的站内搜索词：去首尾空白、跳过疑似邮箱输入，并限制最大长度。
 */
export function sanitizeAnalyticsSearchQuery(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;

  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 必须在截断前检查 @，避免长输入把域名部分截掉后漏报疑似邮箱。
  if (/[@\uFF20]/.test(trimmed)) return null;

  const truncated = Array.from(trimmed)
    .slice(0, MAX_ANALYTICS_SEARCH_QUERY_LENGTH)
    .join("")
    .trimEnd();

  return truncated || null;
}

/**
 * 在浏览器端安全上报文章搜索事件；SSR 或统计脚本未加载时不抛错。
 */
export function trackArticleSearch(rawQuery: string): boolean {
  if (typeof window === "undefined") return false;

  const query = sanitizeAnalyticsSearchQuery(rawQuery);
  if (!query) return false;

  const track = window.umami?.track;
  if (typeof track !== "function") return false;

  track("article-search", { query });
  return true;
}
