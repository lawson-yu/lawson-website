import { describe, expect, test } from "vitest";
import {
  resolveContentSubmitConfirmation,
  resolveEffectiveSlug,
  type ContentConfirmationMessages,
} from "@/components/admin/content-editor-confirmation";
import {
  createContentActionResponse,
  createInitialContentActionState,
  decodeSubmittedMediaKey,
  isPrismaUniqueViolation,
  mapPersistenceErrorMessage,
  readFeaturedRankRequest,
  readFormBoolean,
  readFormText,
  readOptionalFormText,
  readTrimmedFormText,
  readUniqueFormTextList,
} from "@/server/content-form";

describe("共享后台表单解码与规范化", () => {
  test("正确读取原始文本、裁剪文本、可选文本、布尔值与去重多值列表", () => {
    const formData = new FormData();
    formData.set("body", "  ## 标题\n\n保留缩进与换行  ");
    formData.set("title", "  深入架构设计  ");
    formData.set("empty", "   ");
    formData.set("enabled", "on");
    formData.set("publishedFlag", "true");
    formData.set("disabledFlag", "false");
    formData.append("tagIds", " tag-1 ");
    formData.append("tagIds", "tag-2");
    formData.append("tagIds", "tag-1");
    formData.append("tagIds", "   ");

    expect(readFormText(formData, "body")).toBe("  ## 标题\n\n保留缩进与换行  ");
    expect(readFormText(formData, "missing")).toBe("");
    expect(readTrimmedFormText(formData, "title")).toBe("深入架构设计");
    expect(readOptionalFormText(formData, "title")).toBe("深入架构设计");
    expect(readOptionalFormText(formData, "empty")).toBeNull();
    expect(readOptionalFormText(formData, "body", { trim: false })).toBe("  ## 标题\n\n保留缩进与换行  ");
    expect(readOptionalFormText(formData, "missing", { trim: false })).toBeNull();

    expect(readFormBoolean(formData, "enabled")).toBe(true);
    expect(readFormBoolean(formData, "publishedFlag")).toBe(true);
    expect(readFormBoolean(formData, "disabledFlag")).toBe(false);
    expect(readFormBoolean(formData, "missing")).toBe(false);

    expect(readUniqueFormTextList(formData, "tagIds")).toEqual(["tag-1", "tag-2"]);
  });

  test("解码文章与作品共用的首页精选排序请求", () => {
    const valid = new FormData();
    valid.set("id", "  item-1  ");
    valid.set("intent", "up");
    expect(readFeaturedRankRequest(valid)).toEqual({ id: "item-1", intent: "up" });

    const invalidIntent = new FormData();
    invalidIntent.set("id", "item-1");
    invalidIntent.set("intent", "invalid");
    expect(readFeaturedRankRequest(invalidIntent)).toBeNull();

    const missingId = new FormData();
    missingId.set("intent", "add");
    expect(readFeaturedRankRequest(missingId)).toBeNull();
  });

  test("统一规范化媒体键并拒绝危险或非法路径", () => {
    const empty = new FormData();
    empty.set("coverImage", "   ");
    expect(decodeSubmittedMediaKey(empty, "coverImage")).toEqual({ ok: true, value: null, raw: "" });

    const relativeKey = new FormData();
    relativeKey.set("coverImageKey", "  media/2026/12/cover.jpg  ");
    expect(decodeSubmittedMediaKey(relativeKey, "coverImageKey")).toEqual({
      ok: true,
      value: "media/2026/12/cover.jpg",
      raw: "media/2026/12/cover.jpg",
    });

    const staticAsset = new FormData();
    staticAsset.set("coverImage", "/images/prototype/article-list/fragment.webp");
    expect(decodeSubmittedMediaKey(staticAsset, "coverImage")).toEqual({
      ok: true,
      value: "/images/prototype/article-list/fragment.webp",
      raw: "/images/prototype/article-list/fragment.webp",
    });

    for (const badValue of ["../secret.png", "javascript:alert(1)", "//cdn.example.com/a.jpg", "https://example.com/a.jpg"]) {
      const formData = new FormData();
      formData.set("coverImage", badValue);
      expect(decodeSubmittedMediaKey(formData, "coverImage")).toEqual({ ok: false, raw: badValue });
    }
  });
});

describe("Prisma P2002 唯一约束错误映射与状态回填协议", () => {
  test("准确识别 P2002 唯一冲突并按文章与作品上下文映射提示文案", () => {
    const slugConflict = { code: "P2002", meta: { target: ["slug"] } };
    const stringTargetConflict = { code: "P2002", meta: { target: "Article_slug_key" } };
    const otherFieldConflict = { code: "P2002", meta: { target: ["email"] } };
    const bareConflict = { code: "P2002" };
    const unknownError = new Error("connection lost");

    expect(isPrismaUniqueViolation(slugConflict, "slug")).toBe(true);
    expect(isPrismaUniqueViolation(stringTargetConflict, "slug")).toBe(true);
    expect(isPrismaUniqueViolation(otherFieldConflict, "slug")).toBe(false);
    expect(isPrismaUniqueViolation(otherFieldConflict)).toBe(true);
    expect(isPrismaUniqueViolation(bareConflict, "slug")).toBe(true);
    expect(isPrismaUniqueViolation(unknownError, "slug")).toBe(false);

    expect(
      mapPersistenceErrorMessage(slugConflict, {
        uniqueViolation: "这个网址已被其他文章使用，请换一个。",
        fallback: "保存失败，请稍后重试。",
        targetField: "slug",
      }),
    ).toBe("这个网址已被其他文章使用，请换一个。");
    expect(
      mapPersistenceErrorMessage(slugConflict, {
        uniqueViolation: "这个作品地址已被使用，请更换后再保存或发布。",
        fallback: "保存失败，请稍后重试。",
        targetField: "slug",
      }),
    ).toBe("这个作品地址已被使用，请更换后再保存或发布。");
    expect(
      mapPersistenceErrorMessage(unknownError, {
        uniqueViolation: "这个作品地址已被使用，请更换后再保存或发布。",
        fallback: "保存失败，请稍后重试。",
        targetField: "slug",
      }),
    ).toBe("保存失败，请稍后重试。");
  });

  test("递增 revision 并完整保留提交值以防校验失败丢失输入", () => {
    const initial = createInitialContentActionState<{ name: string; description: string; type: string }>();
    expect(initial).toEqual({ revision: 0, values: {} });

    const next = createContentActionResponse(
      initial,
      { kind: "error", message: "更新公开作品前请补齐：简介。", missing: ["简介"] },
      { name: "已修改标题", description: "", type: "开源项目" },
    );

    expect(next.revision).toBe(1);
    expect(next.kind).toBe("error");
    expect(next.missing).toEqual(["简介"]);
    expect(next.values).toEqual({ name: "已修改标题", description: "", type: "开源项目" });
  });
});

describe("文章与作品首次发布冻结 slug 确认判定", () => {
  const articleMessages: ContentConfirmationMessages = {
    updatePublished: "保存后文章将立即更新到公开页面。确定保存吗？",
    firstPublish: (slug) => `确认首次发布到 /articles/${slug} 吗？`,
    republish: (slug) => `确认重新发布到 /articles/${slug} 吗？`,
    withdraw: "撤下后文章会从公开列表和收录入口移除。确定撤下吗？",
  };

  const projectMessages: ContentConfirmationMessages = {
    updatePublished: "保存后会立即更新公开作品。确认继续吗？",
    firstPublish: (slug) => `请确认作品地址为“${slug}”。首次发布后地址和首次发布时间将固定。`,
    republish: () => "重新发布会恢复原地址和首次发布时间。确认继续吗？",
    withdraw: "撤下后作品会立即从公开列表移除，站内地址将返回 404。确认撤下吗？",
  };

  test("优先解析当前输入 slug，其次回退已保存 slug 与占位符", () => {
    expect(resolveEffectiveSlug("  new-slug  ", "old-slug")).toBe("new-slug");
    expect(resolveEffectiveSlug("   ", "saved-slug")).toBe("saved-slug");
    expect(resolveEffectiveSlug("", null)).toBe("…");
  });

  test("文章链路：草稿保存免确认，首次发布冻结 slug、已发布更新、重新发布与撤下均返回对应确认", () => {
    expect(
      resolveContentSubmitConfirmation({
        intent: "save",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "draft-post",
        messages: articleMessages,
      }),
    ).toEqual({ required: false });

    expect(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "first-article",
        savedSlug: "old-draft",
        messages: articleMessages,
      }),
    ).toEqual({
      required: true,
      reason: "first-publish-freeze-slug",
      slug: "first-article",
      message: "确认首次发布到 /articles/first-article 吗？",
    });

    expect(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: true,
        currentSlug: "ignored-edit",
        savedSlug: "frozen-article",
        messages: articleMessages,
      }),
    ).toEqual({
      required: true,
      reason: "republish",
      slug: "frozen-article",
      message: "确认重新发布到 /articles/frozen-article 吗？",
    });

    expect(
      resolveContentSubmitConfirmation({
        intent: "save",
        isPublished: true,
        slugIsFixed: true,
        savedSlug: "frozen-article",
        messages: articleMessages,
      }),
    ).toEqual({
      required: true,
      reason: "update-published",
      slug: "frozen-article",
      message: "保存后文章将立即更新到公开页面。确定保存吗？",
    });

    expect(
      resolveContentSubmitConfirmation({
        intent: "withdraw",
        isPublished: true,
        slugIsFixed: true,
        savedSlug: "frozen-article",
        messages: articleMessages,
      }),
    ).toEqual({
      required: true,
      reason: "withdraw",
      slug: "frozen-article",
      message: "撤下后文章会从公开列表和收录入口移除。确定撤下吗？",
    });
  });

  test("作品链路：首次发布使用当前编辑态 slug 提示冻结，已撤下重新发布走恢复原地址确认", () => {
    expect(
      resolveContentSubmitConfirmation({
        intent: "save",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "draft-project",
        messages: projectMessages,
      }),
    ).toEqual({ required: false });

    expect(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "live-edited-slug",
        savedSlug: "draft-project",
        messages: projectMessages,
      }),
    ).toEqual({
      required: true,
      reason: "first-publish-freeze-slug",
      slug: "live-edited-slug",
      message: "请确认作品地址为“live-edited-slug”。首次发布后地址和首次发布时间将固定。",
    });

    expect(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: true,
        savedSlug: "frozen-project",
        messages: projectMessages,
      }),
    ).toEqual({
      required: true,
      reason: "republish",
      slug: "frozen-project",
      message: "重新发布会恢复原地址和首次发布时间。确认继续吗？",
    });

    expect(
      resolveContentSubmitConfirmation({
        intent: "withdraw",
        isPublished: true,
        slugIsFixed: true,
        savedSlug: "frozen-project",
        messages: projectMessages,
      }),
    ).toEqual({
      required: true,
      reason: "withdraw",
      slug: "frozen-project",
      message: "撤下后作品会立即从公开列表移除，站内地址将返回 404。确认撤下吗？",
    });
  });
});
