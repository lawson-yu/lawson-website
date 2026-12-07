import assert from "node:assert/strict";
import { describe, test } from "node:test";
import "./register-paths.mjs";

const {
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
} = await import("../src/server/content-form.ts");

const {
  resolveContentSubmitConfirmation,
  resolveEffectiveSlug,
} = await import("../src/components/admin/content-editor-confirmation.ts");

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

    assert.equal(readFormText(formData, "body"), "  ## 标题\n\n保留缩进与换行  ");
    assert.equal(readFormText(formData, "missing"), "");
    assert.equal(readTrimmedFormText(formData, "title"), "深入架构设计");
    assert.equal(readOptionalFormText(formData, "title"), "深入架构设计");
    assert.equal(readOptionalFormText(formData, "empty"), null);
    assert.equal(readOptionalFormText(formData, "body", { trim: false }), "  ## 标题\n\n保留缩进与换行  ");
    assert.equal(readOptionalFormText(formData, "missing", { trim: false }), null);

    assert.equal(readFormBoolean(formData, "enabled"), true);
    assert.equal(readFormBoolean(formData, "publishedFlag"), true);
    assert.equal(readFormBoolean(formData, "disabledFlag"), false);
    assert.equal(readFormBoolean(formData, "missing"), false);

    assert.deepEqual(readUniqueFormTextList(formData, "tagIds"), ["tag-1", "tag-2"]);
  });

  test("解码文章与作品共用的首页精选排序请求", () => {
    const valid = new FormData();
    valid.set("id", "  item-1  ");
    valid.set("intent", "up");
    assert.deepEqual(readFeaturedRankRequest(valid), { id: "item-1", intent: "up" });

    const invalidIntent = new FormData();
    invalidIntent.set("id", "item-1");
    invalidIntent.set("intent", "invalid");
    assert.equal(readFeaturedRankRequest(invalidIntent), null);

    const missingId = new FormData();
    missingId.set("intent", "add");
    assert.equal(readFeaturedRankRequest(missingId), null);
  });

  test("统一规范化媒体键并拒绝危险或非法路径", () => {
    const empty = new FormData();
    empty.set("coverImage", "   ");
    assert.deepEqual(decodeSubmittedMediaKey(empty, "coverImage"), { ok: true, value: null, raw: "" });

    const relativeKey = new FormData();
    relativeKey.set("coverImageKey", "  media/2026/12/cover.jpg  ");
    assert.deepEqual(decodeSubmittedMediaKey(relativeKey, "coverImageKey"), {
      ok: true,
      value: "media/2026/12/cover.jpg",
      raw: "media/2026/12/cover.jpg",
    });

    const staticAsset = new FormData();
    staticAsset.set("coverImage", "/images/prototype/article-list/fragment.webp");
    assert.deepEqual(decodeSubmittedMediaKey(staticAsset, "coverImage"), {
      ok: true,
      value: "/images/prototype/article-list/fragment.webp",
      raw: "/images/prototype/article-list/fragment.webp",
    });

    for (const badValue of ["../secret.png", "javascript:alert(1)", "//cdn.example.com/a.jpg", "https://example.com/a.jpg"]) {
      const formData = new FormData();
      formData.set("coverImage", badValue);
      assert.deepEqual(decodeSubmittedMediaKey(formData, "coverImage"), { ok: false, raw: badValue });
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

    assert.equal(isPrismaUniqueViolation(slugConflict, "slug"), true);
    assert.equal(isPrismaUniqueViolation(stringTargetConflict, "slug"), true);
    assert.equal(isPrismaUniqueViolation(otherFieldConflict, "slug"), false);
    assert.equal(isPrismaUniqueViolation(otherFieldConflict), true);
    assert.equal(isPrismaUniqueViolation(bareConflict, "slug"), true);
    assert.equal(isPrismaUniqueViolation(unknownError, "slug"), false);

    assert.equal(
      mapPersistenceErrorMessage(slugConflict, {
        uniqueViolation: "这个网址已被其他文章使用，请换一个。",
        fallback: "保存失败，请稍后重试。",
        targetField: "slug",
      }),
      "这个网址已被其他文章使用，请换一个。",
    );
    assert.equal(
      mapPersistenceErrorMessage(slugConflict, {
        uniqueViolation: "这个作品地址已被使用，请更换后再保存或发布。",
        fallback: "保存失败，请稍后重试。",
        targetField: "slug",
      }),
      "这个作品地址已被使用，请更换后再保存或发布。",
    );
    assert.equal(
      mapPersistenceErrorMessage(unknownError, {
        uniqueViolation: "这个作品地址已被使用，请更换后再保存或发布。",
        fallback: "保存失败，请稍后重试。",
        targetField: "slug",
      }),
      "保存失败，请稍后重试。",
    );
  });

  test("递增 revision 并完整保留提交值以防校验失败丢失输入", () => {
    const initial = createInitialContentActionState();
    assert.deepEqual(initial, { revision: 0, values: {} });

    const next = createContentActionResponse(
      initial,
      { kind: "error", message: "更新公开作品前请补齐：简介。", missing: ["简介"] },
      { name: "已修改标题", description: "", type: "开源项目" },
    );

    assert.equal(next.revision, 1);
    assert.equal(next.kind, "error");
    assert.deepEqual(next.missing, ["简介"]);
    assert.deepEqual(next.values, { name: "已修改标题", description: "", type: "开源项目" });
  });
});

describe("文章与作品首次发布冻结 slug 确认判定", () => {
  const articleMessages = {
    updatePublished: "保存后文章将立即更新到公开页面。确定保存吗？",
    firstPublish: (slug) => `确认首次发布到 /articles/${slug} 吗？`,
    republish: (slug) => `确认重新发布到 /articles/${slug} 吗？`,
    withdraw: "撤下后文章会从公开列表和收录入口移除。确定撤下吗？",
  };

  const projectMessages = {
    updatePublished: "保存后会立即更新公开作品。确认继续吗？",
    firstPublish: (slug) => `请确认作品地址为“${slug}”。首次发布后地址和首次发布时间将固定。`,
    republish: () => "重新发布会恢复原地址和首次发布时间。确认继续吗？",
    withdraw: "撤下后作品会立即从公开列表移除，站内地址将返回 404。确认撤下吗？",
  };

  test("优先解析当前输入 slug，其次回退已保存 slug 与占位符", () => {
    assert.equal(resolveEffectiveSlug("  new-slug  ", "old-slug"), "new-slug");
    assert.equal(resolveEffectiveSlug("   ", "saved-slug"), "saved-slug");
    assert.equal(resolveEffectiveSlug("", null), "…");
  });

  test("文章链路：草稿保存免确认，首次发布冻结 slug、已发布更新、重新发布与撤下均返回对应确认", () => {
    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "save",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "draft-post",
        messages: articleMessages,
      }),
      { required: false },
    );

    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "first-article",
        savedSlug: "old-draft",
        messages: articleMessages,
      }),
      {
        required: true,
        reason: "first-publish-freeze-slug",
        slug: "first-article",
        message: "确认首次发布到 /articles/first-article 吗？",
      },
    );

    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: true,
        currentSlug: "ignored-edit",
        savedSlug: "frozen-article",
        messages: articleMessages,
      }),
      {
        required: true,
        reason: "republish",
        slug: "frozen-article",
        message: "确认重新发布到 /articles/frozen-article 吗？",
      },
    );

    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "save",
        isPublished: true,
        slugIsFixed: true,
        savedSlug: "frozen-article",
        messages: articleMessages,
      }),
      {
        required: true,
        reason: "update-published",
        slug: "frozen-article",
        message: "保存后文章将立即更新到公开页面。确定保存吗？",
      },
    );

    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "withdraw",
        isPublished: true,
        slugIsFixed: true,
        savedSlug: "frozen-article",
        messages: articleMessages,
      }),
      {
        required: true,
        reason: "withdraw",
        slug: "frozen-article",
        message: "撤下后文章会从公开列表和收录入口移除。确定撤下吗？",
      },
    );
  });

  test("作品链路：首次发布使用当前编辑态 slug 提示冻结，已撤下重新发布走恢复原地址确认", () => {
    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "save",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "draft-project",
        messages: projectMessages,
      }),
      { required: false },
    );

    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: false,
        currentSlug: "live-edited-slug",
        savedSlug: "draft-project",
        messages: projectMessages,
      }),
      {
        required: true,
        reason: "first-publish-freeze-slug",
        slug: "live-edited-slug",
        message: "请确认作品地址为“live-edited-slug”。首次发布后地址和首次发布时间将固定。",
      },
    );

    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "publish",
        isPublished: false,
        slugIsFixed: true,
        savedSlug: "frozen-project",
        messages: projectMessages,
      }),
      {
        required: true,
        reason: "republish",
        slug: "frozen-project",
        message: "重新发布会恢复原地址和首次发布时间。确认继续吗？",
      },
    );

    assert.deepEqual(
      resolveContentSubmitConfirmation({
        intent: "withdraw",
        isPublished: true,
        slugIsFixed: true,
        savedSlug: "frozen-project",
        messages: projectMessages,
      }),
      {
        required: true,
        reason: "withdraw",
        slug: "frozen-project",
        message: "撤下后作品会立即从公开列表移除，站内地址将返回 404。确认撤下吗？",
      },
    );
  });
});
