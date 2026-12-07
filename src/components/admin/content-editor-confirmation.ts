export type ContentSubmitIntent = "save" | "publish" | "withdraw";

export type ContentConfirmationReason =
  | "update-published"
  | "first-publish-freeze-slug"
  | "republish"
  | "withdraw";

export type ContentConfirmationMessages = {
  updatePublished: string;
  firstPublish: (slug: string) => string;
  republish: (slug: string) => string;
  withdraw: string;
};

export type ContentConfirmationInput = {
  intent: ContentSubmitIntent;
  isPublished: boolean;
  slugIsFixed: boolean;
  currentSlug?: string | null;
  savedSlug?: string | null;
  fallbackSlug?: string;
  messages: ContentConfirmationMessages;
};

export type ContentConfirmationDecision =
  | { required: false }
  | {
      required: true;
      reason: ContentConfirmationReason;
      message: string;
      slug: string;
    };

/**
 * 解析用于确认提示的有效 slug：优先使用当前输入值，其次回退到已保存值与占位符。
 */
export function resolveEffectiveSlug(
  currentSlug?: string | null,
  savedSlug?: string | null,
  fallback = "…",
): string {
  const current = currentSlug?.trim();
  if (current) return current;
  const saved = savedSlug?.trim();
  if (saved) return saved;
  return fallback;
}

/**
 * 统一判定文章与作品编辑器提交前是否需要二次确认：
 * - 保存已发布内容：提示立即更新公开页面；
 * - 首次发布（slug 尚未冻结）：提示冻结 slug 并确认发布地址；
 * - 重新发布（slug 已冻结）：提示恢复原地址与首次发布时间；
 * - 撤下公开内容：提示从公开入口移除。
 */
export function resolveContentSubmitConfirmation(
  input: ContentConfirmationInput,
): ContentConfirmationDecision {
  const fallback = input.fallbackSlug ?? "…";

  if (input.intent === "save") {
    if (!input.isPublished) return { required: false };
    return {
      required: true,
      reason: "update-published",
      message: input.messages.updatePublished,
      slug: resolveEffectiveSlug(input.savedSlug, input.currentSlug, fallback),
    };
  }

  if (input.intent === "publish") {
    if (!input.slugIsFixed) {
      const slug = resolveEffectiveSlug(input.currentSlug, input.savedSlug, fallback);
      return {
        required: true,
        reason: "first-publish-freeze-slug",
        message: input.messages.firstPublish(slug),
        slug,
      };
    }

    const slug = resolveEffectiveSlug(input.savedSlug, input.currentSlug, fallback);
    return {
      required: true,
      reason: "republish",
      message: input.messages.republish(slug),
      slug,
    };
  }

  return {
    required: true,
    reason: "withdraw",
    message: input.messages.withdraw,
    slug: resolveEffectiveSlug(input.savedSlug, input.currentSlug, fallback),
  };
}
