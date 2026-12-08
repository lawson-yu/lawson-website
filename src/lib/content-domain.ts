/** 支持的正文语言列表。 */
export const CONTENT_LANGUAGES = ["zh", "en"] as const;

export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];

/** 判断给定值是否为受支持的正文语言。 */
export function isContentLanguage(value: unknown): value is ContentLanguage {
  return value === "zh" || value === "en";
}

/** 将正文语言或可空输入归一化为路由与元数据使用的语言标识。 */
export function getContentLocale(value: string | null | undefined): ContentLanguage {
  return value === "en" ? "en" : "zh";
}

/** 校验内容 slug 是否仅包含小写字母、数字与单连字符分隔段。 */
export function isValidSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}
