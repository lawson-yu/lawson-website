import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("next/cache", () => ({
  cacheTag: () => {},
}));

import { seedDemoDatabase } from "../../prisma/seed";
import { getPublishedArticle, getPublishedArticles } from "@/server/articles";
import {
  ARTICLES_CACHE_TAG,
  PROJECTS_CACHE_TAG,
  deleteContent,
  publishProjectRecord,
  queryAdminContentPage,
  saveArticleRecord,
  saveProjectRecord,
  updateFeaturedContentRank,
  withdrawContent,
} from "@/server/content-lifecycle";
import { getPrisma } from "@/server/db";
import { getPublishedProject, getPublishedProjects } from "@/server/projects";
import { startTempPostgres, type TempPostgresHandle } from "./postgres-fixture";

const LEGACY_INTRODUCTION = "  原文介绍\n保留换行  ";

describe("数据库迁移、初始化、内容生命周期与备份恢复集成测试", () => {
  let handle: TempPostgresHandle;
  let prisma: ReturnType<typeof getPrisma> | undefined;
  let restored: Client | undefined;
  let backupDirectory: string;
  let backupScript: string;
  let restoreScript: string;

  const backup = () =>
    execFileSync(
      "bash",
      [
        "-c",
        'source "$1"; shift; backup_postgres docker "$@"',
        "bash",
        backupScript,
        ...handle.composeArgs,
      ],
      handle.execOptions,
    );

  const restore = (filePath: string) =>
    execFileSync(
      "bash",
      [
        "-c",
        'source "$1"; file="$2"; shift 2; restore_postgres "$file" docker "$@"',
        "bash",
        restoreScript,
        filePath,
        ...handle.composeArgs,
      ],
      handle.execOptions,
    );

  const initializeSite = () =>
    execFileSync(
      "pnpm",
      ["exec", "prisma", "db", "execute", "--file", "prisma/initialize-site.sql"],
      handle.execOptions,
    );

  beforeAll(() => {
    handle = startTempPostgres({
      dirPrefix: "lawson-database-test-",
      projectPrefix: "lawson-test",
      commandTimeoutMs: 30_000,
      extraEnv: {
        BACKUP_RETENTION: "2",
        COS_BACKUP_BUCKET: "",
      },
    });
    backupDirectory = join(handle.directory, "backups", "postgres archive\n测试");
    backupScript = join(handle.root, "scripts", "backup-postgres.sh");
    restoreScript = join(handle.root, "scripts", "restore-postgres.sh");
    handle.env.BACKUP_DIR = backupDirectory;
  });

  afterAll(async () => {
    try {
      await restored?.end();
      await prisma?.$disconnect();
    } finally {
      await handle?.cleanup();
    }
  });

  test("历史迁移兼容旧数据并由 prisma migrate deploy 升级", async () => {
    for (const migration of ["20261106214211_init", "20261125225222_add_site_settings"]) {
      const database = new Client({ connectionString: handle.databaseUrl });
      await database.connect();
      try {
        await database.query(
          readFileSync(join(handle.root, "prisma", "migrations", migration, "migration.sql"), "utf8"),
        );
      } finally {
        await database.end();
      }
      execFileSync("pnpm", ["exec", "prisma", "migrate", "resolve", "--applied", migration], handle.execOptions);
    }

    const legacyDatabase = new Client({ connectionString: handle.databaseUrl });
    await legacyDatabase.connect();
    try {
      await legacyDatabase.query('INSERT INTO "SiteSetting" ("updatedAt") VALUES (CURRENT_TIMESTAMP)');
      const heroMigration = readFileSync(
        join(handle.root, "prisma", "migrations", "20261202164638_bilingual_hero", "migration.sql"),
        "utf8",
      );
      // 回滚此轮迁移，以便用同一条设置继续验证有旧文案的情况。
      await legacyDatabase.query("BEGIN");
      try {
        await legacyDatabase.query(heroMigration);
        const { rows } = await legacyDatabase.query('SELECT "heroIntroduction", "heroIntroductionEn" FROM "SiteSetting"');
        expect(rows).toEqual([{ heroIntroduction: null, heroIntroductionEn: null }]);
      } finally {
        await legacyDatabase.query("ROLLBACK");
      }

      await legacyDatabase.query('UPDATE "SiteSetting" SET "heroIntroduction" = $1 WHERE "id" = 1', [
        LEGACY_INTRODUCTION,
      ]);
      await legacyDatabase.query(
        `INSERT INTO "Project" ("id", "slug", "name", "description", "url", "featured", "createdAt", "updatedAt")
         VALUES
           ('legacy-external', 'legacy-external', '旧外链作品', '保留既有外部作品。', 'https://legacy.example/work', true, '2025-03-04T05:06:07Z', '2025-03-04T05:06:07Z'),
           ('legacy-internal', 'legacy-internal', '未完成作品', '缺少公开入口的旧作品。', null, false, '2025-04-05T06:07:08Z', '2025-04-05T06:07:08Z'),
           ('legacy-http-external', 'legacy-http-external', '旧 HTTP 外链作品', '保留有效 HTTP 作品。', 'http://legacy-http.example/work', false, '2025-04-06T06:07:08Z', '2025-04-06T06:07:08Z'),
           ('legacy-spaced-url', 'legacy-spaced-url', '含空白的旧链接', '不应公开。', 'https://legacy example.com/work', false, '2025-04-07T06:07:08Z', '2025-04-07T06:07:08Z'),
           ('legacy-no-host', 'legacy-no-host', '缺少主机的旧链接', '不应公开。', 'https:///work', false, '2025-04-08T06:07:08Z', '2025-04-08T06:07:08Z'),
           ('legacy-query-host', 'legacy-query-host', '查询串伪装主机的旧链接', '不应公开。', 'https://?target=legacy.example', false, '2025-04-09T06:07:08Z', '2025-04-09T06:07:08Z')`,
      );
    } finally {
      await legacyDatabase.end();
    }

    execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], handle.execOptions);
    prisma = getPrisma();
    const migratedSiteSetting = await prisma.siteSetting.findUniqueOrThrow({ where: { id: 1 } });
    expect(migratedSiteSetting.heroIntroduction).toBe(LEGACY_INTRODUCTION);
    expect(migratedSiteSetting.heroIntroductionEn).toBe(LEGACY_INTRODUCTION);
  });

  test("initialize-site.sql 幂等初始化默认设置且并发 seedDemoDatabase 不重复写入", async () => {
    const db = prisma ?? getPrisma();
    prisma = db;

    await db.siteSetting.delete({ where: { id: 1 } });
    initializeSite();
    const defaults = await db.siteSetting.findUniqueOrThrow({ where: { id: 1 } });
    expect(defaults.heroIntroduction).toBe("全栈工程师，喜欢把麻烦事做成好用的软件。");
    expect(defaults.heroIntroductionEn).toBe(
      "Full-stack engineer. I like turning hassles into useful software.",
    );
    expect(defaults.contactUrl).toBe("mailto:lawson.yu.lee@gmail.com");
    expect(defaults.socialLinks).toEqual([
      { name: "X", url: "https://x.com/lawson_zz", icon: "x" },
      { name: "GitHub", url: "https://github.com/lawson-yu", icon: "github" },
    ]);
    expect(await db.article.count()).toBe(0);
    expect(await db.project.count()).toBe(6);

    const savedSettings = await db.siteSetting.update({
      where: { id: 1 },
      data: {
        heroIntroduction: LEGACY_INTRODUCTION,
        heroIntroductionEn: null,
        contactUrl: null,
        socialLinks: [],
      },
    });
    initializeSite();
    expect(await db.siteSetting.findUnique({ where: { id: 1 } })).toEqual(savedSettings);

    await Promise.all([seedDemoDatabase(handle.databaseUrl), seedDemoDatabase(handle.databaseUrl)]);
    expect(await db.siteSetting.findUnique({ where: { id: 1 } })).toEqual(savedSettings);

    const legacyExternal = await db.project.findUniqueOrThrow({ where: { slug: "legacy-external" } });
    expect(legacyExternal.status).toBe("PUBLISHED");
    expect(legacyExternal.cardTarget).toBe("EXTERNAL");
    expect(legacyExternal.featuredRank).toBe(1);
    expect(legacyExternal.firstPublishedAt?.toISOString()).toBe("2025-03-04T05:06:07.000Z");
    expect(legacyExternal.url).toBe("https://legacy.example/work");

    const legacyInternal = await db.project.findUniqueOrThrow({ where: { slug: "legacy-internal" } });
    expect(legacyInternal.status).toBe("DRAFT");
    expect(legacyInternal.cardTarget).toBe("INTERNAL");
    expect(legacyInternal.firstPublishedAt).toBeNull();

    const legacyHttpExternal = await db.project.findUniqueOrThrow({
      where: { slug: "legacy-http-external" },
    });
    expect(legacyHttpExternal.status).toBe("PUBLISHED");
    expect(legacyHttpExternal.cardTarget).toBe("EXTERNAL");
    expect(legacyHttpExternal.firstPublishedAt?.toISOString()).toBe("2025-04-06T06:07:08.000Z");
    expect(legacyHttpExternal.url).toBe("http://legacy-http.example/work");

    for (const [slug, url] of [
      ["legacy-spaced-url", "https://legacy example.com/work"],
      ["legacy-no-host", "https:///work"],
      ["legacy-query-host", "https://?target=legacy.example"],
    ] as const) {
      const project = await db.project.findUniqueOrThrow({ where: { slug } });
      expect(project.status, `${slug} 不应被迁移为公开作品`).toBe("DRAFT");
      expect(project.cardTarget).toBe("INTERNAL");
      expect(project.firstPublishedAt).toBeNull();
      expect(project.url, "迁移应保留原始数据以供后台修复").toBe(url);
    }

    const seededExternal = await db.project.findUniqueOrThrow({ where: { slug: "personal-website" } });
    expect(seededExternal.status).toBe("PUBLISHED");
    expect(seededExternal.cardTarget).toBe("EXTERNAL");
    expect(seededExternal.type).toBe("个人网站");
    expect(seededExternal.featuredRank).toBe(1);

    const seededInternal = await db.project.findUniqueOrThrow({ where: { slug: "side-project" } });
    expect(seededInternal.status).toBe("DRAFT");
    expect(seededInternal.cardTarget).toBe("INTERNAL");
    expect(seededInternal.firstPublishedAt).toBeNull();

    await expect(db.siteSetting.create({ data: { id: 2 } })).rejects.toThrow();

    const projects = await db.project.findMany({ orderBy: { slug: "asc" } });
    expect(projects.map((project) => project.slug)).toEqual([
      "demo-field-notes",
      "demo-interface-atlas",
      "demo-reading-room",
      "legacy-external",
      "legacy-http-external",
      "legacy-internal",
      "legacy-no-host",
      "legacy-query-host",
      "legacy-spaced-url",
      "open-source-tool",
      "personal-website",
      "side-project",
    ]);
    expect(await db.article.count(), "重复导入不应增加演示文章").toBe(7);
  });

  test("内容状态流转、精选并发排位、撤下保槽位、删除压缩与语句超时保护", async () => {
    const db = prisma ?? getPrisma();
    prisma = db;

    const incompleteArticle = await db.article.create({ data: { title: "未完成的草稿" } });
    expect(incompleteArticle.status).toBe("DRAFT");
    expect(incompleteArticle.slug).toBeNull();
    expect(incompleteArticle.firstPublishedAt).toBeNull();

    await db.article.create({
      data: {
        slug: "published-article",
        title: "已发布的文章",
        excerpt: "文章摘要。",
        bodyLanguage: "zh",
        body: "## 主要内容\n\n正文中的可见内容。\n\nSetext Heading\n---",
        coverImageKey: "articles/test-cover.webp",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-11-20T00:00:00.000Z"),
        tags: { create: [{ name: "AI" }] },
      },
    });
    await db.article.create({
      data: { slug: "withdrawn-article", title: "已撤下的文章", status: "WITHDRAWN" },
    });
    await db.article.create({
      data: { slug: "draft-article", title: "未发布的文章", status: "DRAFT" },
    });
    await db.project.createMany({
      data: [
        {
          id: "published-internal-project",
          slug: "published-internal-project",
          name: "已发布作品",
          description: "验证生产进程从数据库读取作品。",
          type: "实验项目",
          body: "## 项目正文\n\n跨语言界面下的项目内容。",
          contentLanguage: "zh",
          cardTarget: "INTERNAL",
          status: "PUBLISHED",
          firstPublishedAt: new Date("2026-11-19T00:00:00.000Z"),
        },
        {
          id: "withdrawn-internal-project",
          slug: "withdrawn-internal-project",
          name: "已撤下内链作品",
          description: "不应公开。",
          cardTarget: "INTERNAL",
          status: "WITHDRAWN",
          firstPublishedAt: new Date("2026-11-18T00:00:00.000Z"),
        },
      ],
    });

    await expect(db.$queryRaw`SELECT pg_sleep(10)`).rejects.toThrow(/timeout|timed out/i);
    expect(await db.project.count()).toBe(14);

    // 穿过内容生命周期深模块接口验证精选排序、撤下保槽位、删除压缩、后台排序与缓存失效。
    const invalidatedBatches: string[][] = [];
    const invalidate = (tags: readonly string[]) => {
      invalidatedBatches.push([...tags]);
    };
    await db.article.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    const lifecycleTime = new Date("2026-12-07T08:00:00.000Z");
    await db.article.createMany({
      data: [
        {
          id: "lifecycle-article-a",
          slug: "lifecycle-article-a",
          title: "生命周期文章 A",
          excerpt: "摘要 A",
          bodyLanguage: "zh",
          body: "正文 A",
          status: "PUBLISHED",
          firstPublishedAt: lifecycleTime,
        },
        {
          id: "lifecycle-article-b",
          slug: "lifecycle-article-b",
          title: "生命周期文章 B",
          excerpt: "摘要 B",
          bodyLanguage: "zh",
          body: "正文 B",
          status: "PUBLISHED",
          firstPublishedAt: lifecycleTime,
        },
      ],
    });

    expect(await updateFeaturedContentRank("articles", "lifecycle-article-a", "add", { invalidate })).toBe(true);
    expect(await updateFeaturedContentRank("articles", "lifecycle-article-b", "add", { invalidate })).toBe(true);
    expect(invalidatedBatches.slice(-2)).toEqual([[ARTICLES_CACHE_TAG], [ARTICLES_CACHE_TAG]]);

    // 并发触发 Serializable 精选移位，确认重试保护下不会抛出 P2034 失败。
    const concurrentMove = await Promise.all([
      updateFeaturedContentRank("articles", "lifecycle-article-b", "up", { invalidate }),
      updateFeaturedContentRank("articles", "lifecycle-article-a", "down", { invalidate }),
    ]);
    expect(concurrentMove.some(Boolean), "并发精选排位调整应至少成功一次且不因序列化冲突崩溃").toBe(
      true,
    );

    // 撤下保留精选槽位，再次撤下返回 unavailable，不存在返回 notFound。
    const beforeWithdraw = await db.article.findUnique({
      where: { id: "lifecycle-article-a" },
      select: { featuredRank: true },
    });
    expect(await withdrawContent("articles", "lifecycle-article-a", { invalidate })).toBe("withdrawn");
    expect(await withdrawContent("articles", "lifecycle-article-a", { invalidate })).toBe("unavailable");
    expect(await withdrawContent("articles", "nonexistent-article-id", { invalidate })).toBe("notFound");
    const afterWithdraw = await db.article.findUnique({
      where: { id: "lifecycle-article-a" },
      select: { status: true, featuredRank: true },
    });
    expect(afterWithdraw?.status).toBe("WITHDRAWN");
    expect(afterWithdraw?.featuredRank, "撤下必须保留原精选槽位").toBe(beforeWithdraw?.featuredRank);

    // 已发布内容不允许直接删除且不触发缓存失效。
    const batchesBeforeReject = invalidatedBatches.length;
    expect(await deleteContent("articles", "lifecycle-article-b", { invalidate })).toBe(false);
    expect(invalidatedBatches.length).toBe(batchesBeforeReject);

    // 删除已撤下且占槽位的文章：自动压缩剩余精选序号，并触发内容缓存失效。
    expect(await deleteContent("articles", "lifecycle-article-a", { invalidate })).toBe(true);
    expect(invalidatedBatches.at(-1)).toEqual([ARTICLES_CACHE_TAG]);
    const remainingFeatured = await db.article.findUnique({
      where: { id: "lifecycle-article-b" },
      select: { featuredRank: true },
    });
    expect(remainingFeatured?.featuredRank, "删除占槽位内容后剩余精选序号应压缩为 1").toBe(1);

    // 验证后台作品列表与文章列表统一使用 updatedAt desc, id desc 排序。
    await db.project.createMany({
      data: [
        {
          id: "lifecycle-project-a",
          slug: "lifecycle-project-a",
          name: "生命周期作品 A",
          description: "描述 A",
          cardTarget: "EXTERNAL",
          url: "https://example.test/a",
          status: "DRAFT",
          updatedAt: lifecycleTime,
        },
        {
          id: "lifecycle-project-b",
          slug: "lifecycle-project-b",
          name: "生命周期作品 B",
          description: "描述 B",
          cardTarget: "EXTERNAL",
          url: "https://example.test/b",
          status: "DRAFT",
          updatedAt: lifecycleTime,
        },
      ],
    });
    const adminProjects = await queryAdminContentPage("projects", {
      status: "DRAFT",
      selection: "ALL",
      page: 1,
    });
    const lifecycleProjectIds = adminProjects.rows
      .map((item) => item.id)
      .filter((itemId) => itemId.startsWith("lifecycle-project-"));
    expect(lifecycleProjectIds).toEqual(["lifecycle-project-b", "lifecycle-project-a"]);
    expect(await deleteContent("projects", "lifecycle-project-a", { invalidate })).toBe(true);
    expect(await deleteContent("projects", "lifecycle-project-b", { invalidate })).toBe(true);
    expect(invalidatedBatches.at(-1)).toEqual([PROJECTS_CACHE_TAG]);
    expect(await withdrawContent("articles", "lifecycle-article-b", { invalidate })).toBe("withdrawn");
    expect(await deleteContent("articles", "lifecycle-article-b", { invalidate })).toBe(true);
  });

  test("文章与作品保存发布事务、首次发布冻结 slug 并发与公开查询可见性/旧数据搜索回退", async () => {
    const db = prisma ?? getPrisma();
    prisma = db;
    const noopOptions = { invalidate: () => {} };

    // 1. 文章保存、标签一致性、首次发布校验、并发冻结 slug 与撤下再发布
    const tag = await db.tag.create({ data: { name: "IntegrationTag" } });
    const missingTagResult = await saveArticleRecord(
      "",
      "save",
      {
        title: "标签缺失草稿",
        excerpt: "",
        bodyLanguage: "zh",
        body: "",
        slug: "",
        coverImageKey: "",
        tagIds: ["nonexistent-tag-id"],
      },
      noopOptions,
    );
    expect(missingTagResult).toEqual({ kind: "tagsChanged" });

    const draftResult = await saveArticleRecord(
      "",
      "save",
      {
        title: "事务文章草稿",
        excerpt: "草稿摘要",
        bodyLanguage: "zh",
        body: "正文包含独特检索词 AlphaNeedle",
        slug: "draft-initial-slug",
        coverImageKey: "",
        tagIds: [tag.id],
      },
      noopOptions,
    );
    expect(draftResult.kind).toBe("saved");
    const articleId = draftResult.kind === "saved" ? draftResult.articleId : "";
    expect((await db.article.findUniqueOrThrow({ where: { id: articleId } })).slug).toBe("draft-initial-slug");

    // 首次发布前允许修改或清空草稿 slug，且空 slug 落库为 null
    const updatedDraftSlug = await saveArticleRecord(
      articleId,
      "save",
      {
        title: "事务文章草稿",
        excerpt: "草稿摘要",
        bodyLanguage: "zh",
        body: "正文包含独特检索词 AlphaNeedle",
        slug: "draft-updated-slug",
        coverImageKey: "",
        tagIds: [tag.id],
      },
      noopOptions,
    );
    expect(updatedDraftSlug).toEqual({ kind: "saved", articleId });
    expect((await db.article.findUniqueOrThrow({ where: { id: articleId } })).slug).toBe("draft-updated-slug");

    const clearedDraftSlug = await saveArticleRecord(
      articleId,
      "save",
      {
        title: "事务文章草稿",
        excerpt: "草稿摘要",
        bodyLanguage: "zh",
        body: "正文包含独特检索词 AlphaNeedle",
        slug: "",
        coverImageKey: "",
        tagIds: [tag.id],
      },
      noopOptions,
    );
    expect(clearedDraftSlug).toEqual({ kind: "saved", articleId });
    expect((await db.article.findUniqueOrThrow({ where: { id: articleId } })).slug).toBeNull();

    const missingPublish = await saveArticleRecord(
      articleId,
      "publish",
      {
        title: "事务文章草稿",
        excerpt: "",
        bodyLanguage: "fr",
        body: "",
        slug: "Invalid_Slug",
        coverImageKey: "",
        tagIds: [tag.id],
      },
      noopOptions,
    );
    expect(missingPublish).toEqual({
      kind: "missingFields",
      missing: ["excerpt", "bodyLanguage", "body", "validSlug"],
    });

    // 并发首次发布同一草稿，只有一个 slug 冻结生效且不会崩于序列化冲突
    const concurrentPublish = await Promise.all([
      saveArticleRecord(
        articleId,
        "publish",
        {
          title: "事务文章已发布",
          excerpt: "有效摘要",
          bodyLanguage: "zh",
          body: "正文包含独特检索词 AlphaNeedle",
          slug: "tx-article-slug-a",
          coverImageKey: "",
          tagIds: [tag.id],
        },
        noopOptions,
      ),
      saveArticleRecord(
        articleId,
        "publish",
        {
          title: "事务文章已发布",
          excerpt: "有效摘要",
          bodyLanguage: "zh",
          body: "正文包含独特检索词 AlphaNeedle",
          slug: "tx-article-slug-b",
          coverImageKey: "",
          tagIds: [tag.id],
        },
        noopOptions,
      ),
    ]);
    expect(concurrentPublish.some((res) => res.kind === "saved")).toBe(true);
    const publishedArticle = await db.article.findUniqueOrThrow({ where: { id: articleId } });
    expect(publishedArticle.status).toBe("PUBLISHED");
    expect(["tx-article-slug-a", "tx-article-slug-b"]).toContain(publishedArticle.slug);
    expect(publishedArticle.firstPublishedAt).not.toBeNull();
    expect(publishedArticle.searchText).toContain("AlphaNeedle");

    // 已发布后禁止修改 slug 与清空必填字段
    expect(
      await saveArticleRecord(
        articleId,
        "save",
        {
          title: "事务文章已发布",
          excerpt: "有效摘要",
          bodyLanguage: "zh",
          body: "正文包含独特检索词 AlphaNeedle",
          slug: "mutated-slug",
          coverImageKey: "",
          tagIds: [tag.id],
        },
        noopOptions,
      ),
    ).toEqual({ kind: "slugFixed" });

    expect(
      await saveArticleRecord(
        articleId,
        "save",
        {
          title: "",
          excerpt: "有效摘要",
          bodyLanguage: "zh",
          body: "正文",
          slug: publishedArticle.slug!,
          coverImageKey: "",
          tagIds: [tag.id],
        },
        noopOptions,
      ),
    ).toEqual({ kind: "missingFields", missing: ["title"] });

    // 2. 公开文章检索：可见性隔离 + 标签过滤 + 旧文章空 searchText 回退
    const legacySearchArticle = await db.article.create({
      data: {
        slug: "legacy-empty-search-text",
        title: "旧数据文章",
        excerpt: "旧摘要",
        bodyLanguage: "zh",
        body: "包含旧检索词 LegacyNeedleToken",
        searchText: "",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-12-01T00:00:00.000Z"),
        tags: { connect: [{ id: tag.id }] },
      },
    });

    const searchedIndexed = await getPublishedArticles(tag.id, 10, "alphaneedle");
    expect(searchedIndexed.map((item) => item.id)).toEqual([articleId]);

    const searchedLegacy = await getPublishedArticles(tag.id, 10, "legacyneedletoken");
    expect(searchedLegacy.map((item) => item.id)).toEqual([legacySearchArticle.id]);

    expect(await getPublishedArticle(publishedArticle.slug!)).not.toBeNull();
    expect(await getPublishedArticle("withdrawn-article")).toBeNull();
    expect(await getPublishedArticle("draft-article")).toBeNull();

    // 撤下后公开不可见，重新发布保持原 firstPublishedAt
    const originalPublishedAt = publishedArticle.firstPublishedAt!.toISOString();
    expect(
      await saveArticleRecord(
        articleId,
        "withdraw",
        {
          title: "",
          excerpt: "",
          bodyLanguage: "",
          body: "",
          slug: "",
          coverImageKey: "",
          tagIds: [],
        },
        noopOptions,
      ),
    ).toEqual({ kind: "withdrawn", articleId });
    expect(await getPublishedArticle(publishedArticle.slug!)).toBeNull();

    const republished = await saveArticleRecord(
      articleId,
      "publish",
      {
        title: "事务文章再发布",
        excerpt: "有效摘要",
        bodyLanguage: "zh",
        body: "正文",
        slug: publishedArticle.slug!,
        coverImageKey: "",
        tagIds: [tag.id],
      },
      noopOptions,
    );
    expect(republished).toEqual({ kind: "saved", articleId });
    expect(
      (await db.article.findUniqueOrThrow({ where: { id: articleId } })).firstPublishedAt?.toISOString(),
    ).toBe(originalPublishedAt);

    // 3. 作品保存/发布状态流转、slug 冲突与公开可见性隔离
    const invalidExternal = await saveProjectRecord(
      "",
      {
        name: "无效外链作品",
        description: "描述",
        type: "工具",
        slug: "tx-project-invalid",
        cardTarget: "EXTERNAL",
        url: "javascript:alert(1)",
        coverImage: null,
        body: null,
        contentLanguage: null,
      },
      noopOptions,
    );
    expect(invalidExternal.kind).toBe("saved");
    const invalidProjectId = invalidExternal.kind === "saved" ? invalidExternal.id : "";
    expect(await publishProjectRecord(invalidProjectId, noopOptions)).toEqual({
      kind: "invalid",
      errors: ["validExternalCardTarget"],
    });

    const validInternal = await saveProjectRecord(
      "",
      {
        name: "事务内链作品",
        description: "描述",
        type: "实验",
        slug: "tx-project-internal",
        cardTarget: "INTERNAL",
        url: null,
        coverImage: null,
        body: "## 详情正文",
        contentLanguage: "zh",
      },
      noopOptions,
    );
    expect(validInternal.kind).toBe("saved");
    const validProjectId = validInternal.kind === "saved" ? validInternal.id : "";
    expect(await publishProjectRecord(validProjectId, noopOptions)).toEqual({ kind: "published" });

    // 已发布作品编辑时禁止清空必填字段且自动冻结原 slug
    const invalidPublishedEdit = await saveProjectRecord(
      validProjectId,
      {
        name: "事务内链作品",
        description: "描述",
        type: "实验",
        slug: "attempted-new-slug",
        cardTarget: "INTERNAL",
        url: null,
        coverImage: null,
        body: "",
        contentLanguage: "zh",
      },
      noopOptions,
    );
    expect(invalidPublishedEdit).toEqual({
      kind: "invalidPublishedEdit",
      errors: ["body"],
    });

    const publicProjects = await getPublishedProjects();
    expect(publicProjects.some((item) => item.id === validProjectId)).toBe(true);
    expect(publicProjects.some((item) => item.id === invalidProjectId)).toBe(false);
    expect(publicProjects.some((item) => item.slug === "withdrawn-internal-project")).toBe(false);
    expect(await getPublishedProject("tx-project-internal")).not.toBeNull();
    expect(await getPublishedProject("withdrawn-internal-project")).toBeNull();

    // 清理本用例创建的数据，避免影响后续备份快照断言
    await db.article.deleteMany({ where: { id: { in: [articleId, legacySearchArticle.id] } } });
    await db.tag.delete({ where: { id: tag.id } });
    await db.project.deleteMany({ where: { id: { in: [invalidProjectId, validProjectId] } } });
  });

  test("backup-postgres.sh 在含空格换行路径下备份并可经 pg_restore 完整恢复，停库失败时保留旧归档", async () => {
    const db = prisma ?? getPrisma();
    prisma = db;

    const databaseProjects = await db.project.findMany({ orderBy: { slug: "asc" } });
    mkdirSync(backupDirectory, { recursive: true });
    const oldDumps = ["20000101", "20010101", "20020101"].map(
      (date) => `lawson_website-${date}T000000Z.dump`,
    );
    for (const dump of oldDumps) writeFileSync(join(backupDirectory, dump), "旧备份测试文件");
    backup();
    const dumps = readdirSync(backupDirectory).sort();
    expect(dumps.length, "含空格和换行的目录中也只保留两份备份").toBe(2);
    expect(dumps[0]).toBe(oldDumps[2]);
    const archive = readFileSync(join(backupDirectory, dumps[1]));

    const address = execFileSync(
      "docker",
      [...handle.composeArgs, "port", "postgres", "5432"],
      handle.execOptions,
    ).trim();
    execFileSync(
      "docker",
      [...handle.composeArgs, "exec", "-T", "postgres", "createdb", "-U", "test", "restored"],
      handle.execOptions,
    );
    execFileSync(
      "docker",
      [
        ...handle.composeArgs,
        "exec",
        "-T",
        "postgres",
        "pg_restore",
        "--exit-on-error",
        "-U",
        "test",
        "-d",
        "restored",
      ],
      { ...handle.execOptions, input: archive },
    );

    restored = new Client({ connectionString: `postgresql://test:test@${address}/restored` });
    await restored.connect();
    const result = await restored.query('SELECT * FROM "Project" ORDER BY slug');
    expect(result.rows, "恢复后所有作品字段必须与备份前一致").toEqual(databaseProjects);

    await restored.end();
    restored = undefined;

    const corruptedDump = join(backupDirectory, "corrupted.dump");
    writeFileSync(corruptedDump, "not-a-valid-pg-dump");
    expect(() => restore(corruptedDump), "损坏归档必须在校验阶段被拒绝").toThrow();
    expect(
      await db.project.findMany({ orderBy: { slug: "asc" } }),
      "损坏归档被拒绝后现有数据不得受影响",
    ).toEqual(databaseProjects);

    await db.project.deleteMany();
    expect(await db.project.count()).toBe(0);
    await db.$disconnect();
    prisma = undefined;

    restore(join(backupDirectory, dumps[1]));

    const verifiedClient = new Client({ connectionString: handle.databaseUrl });
    await verifiedClient.connect();
    try {
      const verified = await verifiedClient.query('SELECT * FROM "Project" ORDER BY slug');
      expect(verified.rows, "restore-postgres.sh 必须将误删后的生产库完整恢复").toEqual(
        databaseProjects,
      );
    } finally {
      await verifiedClient.end();
    }

    execFileSync("docker", [...handle.composeArgs, "stop", "postgres"], handle.execOptions);
    expect(() => backup()).toThrow();
    expect(
      readdirSync(backupDirectory)
        .filter((name) => name !== "corrupted.dump")
        .sort(),
      "备份失败不能删除旧备份或留下临时文件",
    ).toEqual(dumps);
    expect(readFileSync(join(backupDirectory, dumps[1]))).toEqual(archive);
  });

  test("备份与恢复脚本通过真实 docker compose run 安全透传含特殊字符的 COS 密钥，并在恢复期间停启运行中的 app 容器", () => {
    const cosProject = `lawson-cos-cli-${Date.now()}`;
    const cosComposeFile = join(handle.directory, "compose.cos.yaml");
    const cosEnvFile = join(handle.directory, ".env.cos");
    const cosWorkDir = join(handle.directory, "cos-work");
    const cosScriptsDir = join(cosWorkDir, "scripts");
    mkdirSync(cosScriptsDir, { recursive: true });

    // 在容器内记录真实收到的环境变量与参数（严禁命令行明文传密钥，且含 # $ 引号空格不得被截断）。
    writeFileSync(
      join(cosScriptsDir, "cos-backup.mjs"),
      `import { copyFileSync, readFileSync, writeFileSync } from "fs";
const [cmd, arg1, arg2] = process.argv.slice(2);
const envSnapshot = {
  bucket: process.env.COS_BACKUP_BUCKET,
  region: process.env.COS_BACKUP_REGION,
  prefix: process.env.COS_BACKUP_PREFIX,
  secretId: process.env.COS_BACKUP_SECRET_ID,
  secretKey: process.env.COS_BACKUP_SECRET_KEY,
};
if (cmd === "list") {
  console.log(JSON.stringify({ cmd, envSnapshot }));
} else if (cmd === "upload") {
  copyFileSync(arg1, "/cos-store/uploaded.dump");
  writeFileSync("/cos-store/upload-env.json", JSON.stringify({ cmd, arg1, envSnapshot }));
} else if (cmd === "download") {
  copyFileSync("/cos-store/uploaded.dump", arg2);
  writeFileSync("/cos-store/download-env.json", JSON.stringify({ cmd, arg1, arg2, envSnapshot }));
}
`,
    );

    const cosStoreDir = join(handle.directory, "cos-store");
    mkdirSync(cosStoreDir, { recursive: true });
    writeFileSync(cosEnvFile, "");
    writeFileSync(
      cosComposeFile,
      `services:
  postgres:
    image: postgres:18-alpine
    environment:
      POSTGRES_USER: test
      POSTGRES_PASSWORD: test
      POSTGRES_DB: test
    healthcheck:
      test: [CMD-SHELL, "pg_isready -U test -d test"]
      interval: 1s
      timeout: 1s
      retries: 20
  app:
    image: postgres:18-alpine
    entrypoint: ["sh", "-c", "trap 'exit 0' TERM INT; while :; do sleep 1; done"]
    healthcheck:
      test: [CMD-SHELL, "true"]
      interval: 1s
      timeout: 1s
      retries: 5
  migrate:
    profiles: ["migration"]
    image: node:24-alpine
    working_dir: /work
    volumes:
      - "${cosWorkDir}:/work:ro"
      - "${cosStoreDir}:/cos-store"
`,
    );

    const cosComposeArgs = [
      "compose",
      "-p",
      cosProject,
      "-f",
      cosComposeFile,
      "--env-file",
      cosEnvFile,
    ];
    const trickySecretKey = `sec#ret$"with'spaces=123`;
    const cosBackupDir = join(handle.directory, "cos-backups");
    const cosEnv = {
      ...handle.env,
      BACKUP_DIR: cosBackupDir,
      BACKUP_RETENTION: "2",
      COS_BACKUP_BUCKET: "lawson-private-backup-125000",
      COS_BACKUP_REGION: "na-siliconvalley",
      COS_BACKUP_PREFIX: "lawson-website/postgres",
      COS_BACKUP_SECRET_ID: "AKID_TEST_123",
      COS_BACKUP_SECRET_KEY: trickySecretKey,
    };
    const cosExecOptions = { ...handle.execOptions, env: cosEnv, timeout: 60_000 };

    try {
      execFileSync("docker", [...cosComposeArgs, "up", "-d", "--wait", "postgres", "app"], cosExecOptions);
      execFileSync(
        "docker",
        [
          ...cosComposeArgs,
          "exec",
          "-T",
          "postgres",
          "psql",
          "-U",
          "test",
          "-d",
          "test",
          "-c",
          "CREATE TABLE item (name text); INSERT INTO item VALUES ('before-delete');",
        ],
        cosExecOptions,
      );

      execFileSync(
        "bash",
        [
          "-c",
          'source "$1"; shift; backup_postgres docker "$@"',
          "bash",
          backupScript,
          ...cosComposeArgs,
        ],
        cosExecOptions,
      );

      const uploadRecord = JSON.parse(readFileSync(join(cosStoreDir, "upload-env.json"), "utf8"));
      expect(uploadRecord.envSnapshot).toEqual({
        bucket: "lawson-private-backup-125000",
        region: "na-siliconvalley",
        prefix: "lawson-website/postgres",
        secretId: "AKID_TEST_123",
        secretKey: trickySecretKey,
      });

      const listOutput = execFileSync(
        "bash",
        [
          "-c",
          'source "$1"; shift; list_cos_backups docker "$@"',
          "bash",
          restoreScript,
          ...cosComposeArgs,
        ],
        cosExecOptions,
      ).trim();
      expect(JSON.parse(listOutput).envSnapshot.secretKey).toBe(trickySecretKey);

      execFileSync(
        "docker",
        [...cosComposeArgs, "exec", "-T", "postgres", "psql", "-U", "test", "-d", "test", "-c", "DELETE FROM item;"],
        cosExecOptions,
      );

      // 删除本地备份目录，模拟本地已轮转清理、从 COS 下载并停启 app 恢复的完整链路。
      const uploadedDumpName = readdirSync(cosBackupDir).find((name) => name.endsWith(".dump"))!;
      execFileSync("rm", ["-rf", cosBackupDir], cosExecOptions);

      execFileSync(
        "bash",
        [
          "-c",
          'source "$1"; file_name="$2"; shift 2; downloaded=$(download_cos_backup "$file_name" docker "$@"); restore_postgres "$downloaded" docker "$@"',
          "bash",
          restoreScript,
          uploadedDumpName,
          ...cosComposeArgs,
        ],
        cosExecOptions,
      );

      const downloadRecord = JSON.parse(readFileSync(join(cosStoreDir, "download-env.json"), "utf8"));
      expect(downloadRecord.envSnapshot.secretKey).toBe(trickySecretKey);

      const appRunningId = execFileSync(
        "docker",
        [...cosComposeArgs, "ps", "-q", "--status", "running", "app"],
        cosExecOptions,
      ).trim();
      expect(appRunningId, "恢复完成后原先运行中的 app 容器必须重新拉起并处于运行态").not.toBe("");

      const restoredValue = execFileSync(
        "docker",
        [
          ...cosComposeArgs,
          "exec",
          "-T",
          "postgres",
          "psql",
          "-tAc",
          "SELECT name FROM item;",
          "-U",
          "test",
          "-d",
          "test",
        ],
        cosExecOptions,
      ).trim();
      expect(restoredValue).toBe("before-delete");
    } finally {
      execFileSync("docker", [...cosComposeArgs, "down", "-v"], cosExecOptions);
    }
  });
});
