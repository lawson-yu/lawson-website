import type { FeaturedIntent } from "../lib/featured-rank.ts";
import { normalizeSubmittedMediaKey } from "../lib/media-url.ts";

export type ContentActionFeedbackKind = "error" | "success";

export type ContentEditorActionState<TValues extends Record<string, unknown>> = {
  revision: number;
  kind?: ContentActionFeedbackKind;
  message?: string;
  missing?: string[];
  values: Partial<TValues>;
};

export type DecodedMediaKeyResult =
  | { ok: true; value: string | null; raw: string }
  | { ok: false; raw: string };

const TRUE_BOOLEAN_VALUES = new Set(["true", "1", "on", "yes"]);
const FEATURED_INTENTS: ReadonlySet<string> = new Set<FeaturedIntent>(["add", "remove", "up", "down"]);

/**
 * 读取表单原始文本字段（保留首尾空白，适用于 Markdown 正文等字段）。
 */
export function readFormText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * 读取并去除首尾空白的表单文本字段。
 */
export function readTrimmedFormText(formData: FormData, name: string): string {
  return readFormText(formData, name).trim();
}

/**
 * 读取可选文本字段：空字符串转为 null。
 */
export function readOptionalFormText(
  formData: FormData,
  name: string,
  options?: { trim?: boolean },
): string | null {
  const shouldTrim = options?.trim ?? true;
  const value = shouldTrim ? readTrimmedFormText(formData, name) : readFormText(formData, name);
  return value ? value : null;
}

/**
 * 读取表单布尔字段（兼容 checkbox 的 "on" 以及 "true"/"1"/"yes"）。
 */
export function readFormBoolean(formData: FormData, name: string): boolean {
  const normalized = readTrimmedFormText(formData, name).toLowerCase();
  return TRUE_BOOLEAN_VALUES.has(normalized);
}

/**
 * 读取并去重表单中的多值字符串字段（忽略非字符串与空值）。
 */
export function readUniqueFormTextList(formData: FormData, name: string): string[] {
  const seen = new Set<string>();
  for (const item of formData.getAll(name)) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed) seen.add(trimmed);
  }
  return [...seen];
}

/**
 * 解码并校验表单提交的媒体键字段：允许留空、合法相对媒体 key 或站内静态路径。
 */
export function decodeSubmittedMediaKey(formData: FormData, name: string): DecodedMediaKeyResult {
  const raw = readTrimmedFormText(formData, name);
  if (!raw) return { ok: true, value: null, raw: "" };
  const normalized = normalizeSubmittedMediaKey(raw);
  if (!normalized) return { ok: false, raw };
  return { ok: true, value: normalized, raw };
}

/**
 * 解码文章与作品共用的首页精选排序表单请求。
 */
export function readFeaturedRankRequest(formData: FormData): { id: string; intent: FeaturedIntent } | null {
  const id = readTrimmedFormText(formData, "id");
  const rawIntent = readTrimmedFormText(formData, "intent");
  if (!id || !FEATURED_INTENTS.has(rawIntent)) return null;
  return { id, intent: rawIntent as FeaturedIntent };
}

/**
 * 判定异常是否为 Prisma P2002 唯一约束冲突；传入 targetField 时优先匹配冲突字段。
 */
export function isPrismaUniqueViolation(error: unknown, targetField?: string): boolean {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "P2002") {
    return false;
  }
  if (!targetField) return true;
  if (!("meta" in error) || typeof error.meta !== "object" || error.meta === null) {
    return true;
  }
  const target = (error.meta as { target?: unknown }).target;
  if (typeof target === "string") return target.includes(targetField);
  if (Array.isArray(target)) return target.some((item) => typeof item === "string" && item.includes(targetField));
  return true;
}

/**
 * 将持久化错误统一映射为面向后台表单的错误提示文案。
 */
export function mapPersistenceErrorMessage(
  error: unknown,
  messages: {
    uniqueViolation: string;
    fallback: string;
    targetField?: string;
  },
): string {
  return isPrismaUniqueViolation(error, messages.targetField)
    ? messages.uniqueViolation
    : messages.fallback;
}

/**
 * 生成后台内容编辑器的初始 action 状态。
 */
export function createInitialContentActionState<TValues extends Record<string, unknown>>(): ContentEditorActionState<TValues> {
  return { revision: 0, values: {} };
}

/**
 * 构造递增 revision 并携带回填字段值的统一 action 响应，避免提交失败后输入丢失。
 */
export function createContentActionResponse<TValues extends Record<string, unknown>>(
  previousState: ContentEditorActionState<TValues>,
  result: { kind: ContentActionFeedbackKind; message: string; missing?: string[] },
  values: Partial<TValues>,
): ContentEditorActionState<TValues> {
  return {
    revision: previousState.revision + 1,
    kind: result.kind,
    message: result.message,
    ...(result.missing ? { missing: result.missing } : {}),
    values,
  };
}
