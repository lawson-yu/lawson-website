import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getPrisma } from "@/server/db";
import {
  deleteVisitorAccount,
  listVisitorRecords,
  pruneExpiredVisitorRecords,
  recordArticleVisit,
  recordProjectVisit,
  recordVisitorLogin,
} from "@/server/visitors";
import { startTempPostgres, type TempPostgresHandle } from "./postgres-fixture";

describe("访客记录分表写入、24 个月清理与级联删除集成测试", () => {
  let handle: TempPostgresHandle;
  let prisma: ReturnType<typeof getPrisma> | undefined;
  let originalAdminEmails: string | undefined;

  const ownerId = "owner-1";
  const coOwnerId = "co-owner-1";
  const visitorId = "visitor-1";
  const publishedArticleId = "art-pub";
  const draftArticleId = "art-draft";
  const incompleteArticleId = "art-incomplete";
  const publishedProjectId = "proj-pub";
  const withdrawnProjectId = "proj-withdrawn";
  const externalProjectId = "proj-external";
  const incompleteProjectId = "proj-incomplete";
  const invalidLanguageProjectId = "proj-invalid-language";

  beforeAll(async () => {
    originalAdminEmails = process.env.ADMIN_EMAILS;
    handle = startTempPostgres({
      dirPrefix: "lawson-visitors-test-",
      projectPrefix: "lawson-test-50",
      commandTimeoutMs: 45_000,
    });
    process.env.ADMIN_EMAILS = "owner@example.test,co-owner@example.test";
    execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], handle.execOptions);

    prisma = getPrisma();

    // 准备站长、测试访客、公开与草稿内容
    await prisma.user.create({
      data: {
        id: ownerId,
        name: "Lawson",
        email: "owner@example.test",
        emailVerified: true,
      },
    });
    await prisma.user.create({
      data: {
        id: coOwnerId,
        name: "Co-owner",
        email: "co-owner@example.test",
        emailVerified: true,
      },
    });
    await prisma.user.create({
      data: {
        id: visitorId,
        name: "Alice Reader",
        email: "alice@example.test",
        emailVerified: true,
        sessions: {
          create: {
            id: "sess-visitor-1",
            token: `tok-${randomUUID()}`,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        },
        accounts: {
          create: {
            id: "acc-visitor-1",
            accountId: "google-alice-1",
            providerId: "google",
          },
        },
      },
    });

    await prisma.article.create({
      data: {
        id: publishedArticleId,
        slug: "published-guide",
        title: "公开指南",
        excerpt: "摘要",
        bodyLanguage: "zh",
        body: "## 正文",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-01-01T00:00:00Z"),
      },
    });
    await prisma.article.create({
      data: {
        id: draftArticleId,
        slug: "draft-guide",
        title: "草稿指南",
        excerpt: "草稿摘要",
        bodyLanguage: "zh",
        body: "## 草稿",
        status: "DRAFT",
      },
    });
    await prisma.project.create({
      data: {
        id: publishedProjectId,
        slug: "internal-tool",
        name: "站内工具",
        description: "说明",
        type: "开发工具",
        body: "## 项目介绍",
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-01-02T00:00:00Z"),
      },
    });
    await prisma.project.create({
      data: {
        id: withdrawnProjectId,
        slug: "withdrawn-tool",
        name: "撤下工具",
        description: "说明",
        type: "开发工具",
        body: "## 撤下",
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "WITHDRAWN",
        firstPublishedAt: new Date("2026-01-03T00:00:00Z"),
      },
    });
    await prisma.project.create({
      data: {
        id: externalProjectId,
        slug: "external-tool",
        name: "外链工具",
        description: "外部访问入口",
        type: "开发工具",
        body: "## 外链内容",
        contentLanguage: "zh",
        cardTarget: "EXTERNAL",
        url: "https://example.com/tool",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-01-04T00:00:00Z"),
      },
    });
    await prisma.project.create({
      data: {
        id: incompleteProjectId,
        slug: "incomplete-tool",
        name: "不完整作品",
        description: "缺少公开内容",
        type: "开发工具",
        body: "",
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-01-05T00:00:00Z"),
      },
    });
    await prisma.project.create({
      data: {
        id: invalidLanguageProjectId,
        slug: "invalid-language-tool",
        name: "未知正文语言作品",
        description: "语言值不在公开选项中",
        type: "开发工具",
        body: "## 内容",
        contentLanguage: "fr",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-01-06T00:00:00Z"),
      },
    });
    await prisma.article.create({
      data: {
        id: incompleteArticleId,
        slug: "incomplete-guide",
        title: "缺少正文语言的文章",
        excerpt: "摘要",
        body: "## 内容",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-01-07T00:00:00Z"),
      },
    });
  });

  afterAll(async () => {
    try {
      await prisma?.$disconnect();
    } finally {
      try {
        await handle?.cleanup();
      } finally {
        if (originalAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
        else process.env.ADMIN_EMAILS = originalAdminEmails;
      }
    }
  });

  test("首次与最近登录时间并发写入保持边界单调", async () => {
    const db = prisma ?? getPrisma();
    const login1 = new Date("2026-10-01T08:00:00Z");
    const login2 = new Date("2026-11-20T09:30:00Z");

    await recordVisitorLogin(visitorId, login1);
    await recordVisitorLogin(visitorId, login2);
    await Promise.all([
      recordVisitorLogin(visitorId, new Date("2026-11-01T09:00:00Z")),
      recordVisitorLogin(visitorId, new Date("2026-11-21T09:30:00Z")),
    ]);

    const refreshedVisitor = await db.user.findUniqueOrThrow({ where: { id: visitorId } });
    expect(refreshedVisitor.firstLoginAt?.toISOString()).toBe(login1.toISOString());
    expect(refreshedVisitor.lastLoginAt?.toISOString()).toBe("2026-11-21T09:30:00.000Z");
  });

  test("分表记录公开文章和站内作品访问并忽略非公开及不完整内容", async () => {
    const db = prisma ?? getPrisma();
    const visit1 = new Date("2026-11-01T10:00:00Z");
    const visit2 = new Date("2026-11-15T12:00:00Z");

    expect(await recordArticleVisit(visitorId, publishedArticleId, visit1)).toBe(true);
    expect(await recordArticleVisit(visitorId, publishedArticleId, visit2)).toBe(true);
    await Promise.all(
      Array.from({ length: 8 }, () => recordArticleVisit(visitorId, publishedArticleId, visit1)),
    );
    expect(
      await recordArticleVisit(visitorId, publishedArticleId, new Date("2026-11-01T08:00:00Z")),
    ).toBe(true);
    expect(await recordArticleVisit(visitorId, draftArticleId, visit1)).toBe(false);
    expect(await recordArticleVisit(visitorId, incompleteArticleId, visit1)).toBe(false);

    expect(await recordProjectVisit(visitorId, publishedProjectId, visit1)).toBe(true);
    expect(await recordProjectVisit(visitorId, publishedProjectId, visit2)).toBe(true);
    await Promise.all(
      Array.from({ length: 8 }, () => recordProjectVisit(visitorId, publishedProjectId, visit1)),
    );
    expect(
      await recordProjectVisit(visitorId, publishedProjectId, new Date("2026-11-01T08:00:00Z")),
    ).toBe(true);
    expect(await recordProjectVisit(visitorId, withdrawnProjectId, visit1)).toBe(false);
    expect(await recordProjectVisit(visitorId, externalProjectId, visit1)).toBe(false);
    expect(await recordProjectVisit(visitorId, incompleteProjectId, visit1)).toBe(false);
    expect(await recordProjectVisit(visitorId, invalidLanguageProjectId, visit1)).toBe(false);

    const records = await listVisitorRecords();
    expect(records.some((item) => item.id === ownerId || item.id === coOwnerId)).toBe(false);

    const aliceRecord = records.find((item) => item.id === visitorId);
    expect(aliceRecord).toBeDefined();
    expect(aliceRecord?.email).toBe("alice@example.test");
    expect(aliceRecord?.name).toBe("Alice Reader");
    expect(aliceRecord?.firstLoginAt.toISOString()).toBe("2026-10-01T08:00:00.000Z");
    expect(aliceRecord?.lastLoginAt.toISOString()).toBe("2026-11-21T09:30:00.000Z");
    expect(aliceRecord?.articleVisits).toHaveLength(1);
    expect(aliceRecord?.articleVisits[0]?.visitCount).toBe(11);
    expect(aliceRecord?.articleVisits[0]?.firstVisitedAt.toISOString()).toBe(
      "2026-11-01T08:00:00.000Z",
    );
    expect(aliceRecord?.articleVisits[0]?.lastVisitedAt.toISOString()).toBe(visit2.toISOString());
    expect(aliceRecord?.projectVisits).toHaveLength(1);
    expect(aliceRecord?.projectVisits[0]?.visitCount).toBe(11);
    expect(aliceRecord?.projectVisits[0]?.firstVisitedAt.toISOString()).toBe(
      "2026-11-01T08:00:00.000Z",
    );
    expect(aliceRecord?.projectVisits[0]?.lastVisitedAt.toISOString()).toBe(visit2.toISOString());

    expect(await db.project.findUnique({ where: { id: externalProjectId } })).not.toBeNull();
    expect(await db.projectVisit.count({ where: { projectId: externalProjectId } })).toBe(0);
    expect(await db.articleVisit.count({ where: { articleId: incompleteArticleId } })).toBe(0);
  });

  test("24 个月清理函数与运维 SQL 脚本只清理过期记录", async () => {
    const db = prisma ?? getPrisma();

    const oldArticle = await db.article.create({
      data: {
        id: "art-old",
        slug: "old-article",
        title: "旧文章",
        excerpt: "摘要",
        bodyLanguage: "zh",
        body: "## 旧正文",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2023-01-01T00:00:00Z"),
      },
    });
    const oldProject = await db.project.create({
      data: {
        id: "proj-old",
        slug: "old-project",
        name: "旧项目",
        description: "说明",
        type: "实验项目",
        body: "## 旧项目",
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2023-01-01T00:00:00Z"),
      },
    });
    await db.articleVisit.create({
      data: {
        visitorId,
        articleId: oldArticle.id,
        firstVisitedAt: new Date("2024-01-01T00:00:00Z"),
        lastVisitedAt: new Date("2024-01-02T00:00:00Z"),
        visitCount: 3,
      },
    });
    await db.projectVisit.create({
      data: {
        visitorId,
        projectId: oldProject.id,
        firstVisitedAt: new Date("2024-01-01T00:00:00Z"),
        lastVisitedAt: new Date("2024-01-02T00:00:00Z"),
        visitCount: 1,
      },
    });

    const pruneResult = await pruneExpiredVisitorRecords(new Date("2026-11-26T00:00:00Z"));
    expect(pruneResult.deletedArticleVisits).toBe(1);
    expect(pruneResult.deletedProjectVisits).toBe(1);
    expect(await db.articleVisit.count({ where: { visitorId } })).toBe(1);
    expect(await db.projectVisit.count({ where: { visitorId } })).toBe(1);

    const expiredDate = new Date(Date.now() - 1000 * 60 * 60 * 24 * 800);
    await db.articleVisit.create({
      data: {
        visitorId,
        articleId: oldArticle.id,
        firstVisitedAt: expiredDate,
        lastVisitedAt: expiredDate,
        visitCount: 1,
      },
    });
    await db.projectVisit.create({
      data: {
        visitorId,
        projectId: oldProject.id,
        firstVisitedAt: expiredDate,
        lastVisitedAt: expiredDate,
        visitCount: 1,
      },
    });

    execFileSync(
      "docker",
      [
        ...handle.composeArgs,
        "exec",
        "-T",
        "postgres",
        "psql",
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "test",
        "-d",
        "test",
      ],
      {
        ...handle.execOptions,
        input: readFileSync(join(handle.root, "scripts", "cleanup-visitor-records.sql")),
      },
    );
    expect(await db.articleVisit.count({ where: { visitorId } })).toBe(1);
    expect(await db.projectVisit.count({ where: { visitorId } })).toBe(1);
  });

  test("站长不可删除自己或同级站长，删除访客级联清理关联数据", async () => {
    const db = prisma ?? getPrisma();

    const selfDelete = await deleteVisitorAccount(ownerId, ownerId);
    expect(selfDelete.ok).toBe(false);
    expect(await db.user.findUnique({ where: { id: ownerId } })).not.toBeNull();

    const coOwnerDelete = await deleteVisitorAccount(coOwnerId, ownerId);
    expect(coOwnerDelete).toEqual({ ok: false, reason: "owner" });
    expect(await db.user.findUnique({ where: { id: coOwnerId } })).not.toBeNull();

    const deleteResult = await deleteVisitorAccount(visitorId, ownerId);
    expect(deleteResult.ok).toBe(true);
    expect(await db.user.findUnique({ where: { id: visitorId } })).toBeNull();
    expect(await db.session.count({ where: { userId: visitorId } })).toBe(0);
    expect(await db.account.count({ where: { userId: visitorId } })).toBe(0);
    expect(await db.articleVisit.count({ where: { visitorId } })).toBe(0);
    expect(await db.projectVisit.count({ where: { visitorId } })).toBe(0);
  });
});
