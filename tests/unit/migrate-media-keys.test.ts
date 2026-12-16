import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  createCosStorageDriver,
  createLocalStorageDriver,
  isLegacyMediaKey,
  migrateMediaKeys,
  parseCliArgs,
  rewriteMediaReferences,
} from "../../scripts/migrate-media-keys.mjs";

async function existsOnDisk(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function writeLocalObject(rootDir: string, key: string, content: string): Promise<void> {
  const target = join(rootDir, key);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
}

function createMemoryDb(initial: {
  articles?: Array<{ id: string; coverImageKey: string | null; body: string }>;
  projects?: Array<{ id: string; coverImage: string | null; body: string | null }>;
}) {
  const articles = (initial.articles ?? []).map((item) => ({ ...item }));
  const projects = (initial.projects ?? []).map((item) => ({ ...item }));

  return {
    articles,
    projects,
    adapter: {
      async listArticles() {
        return articles.map((item) => ({ ...item }));
      },
      async updateArticle(id: string, data: { coverImageKey: string | null; body: string }) {
        const target = articles.find((item) => item.id === id);
        if (target) {
          target.coverImageKey = data.coverImageKey;
          target.body = data.body;
        }
      },
      async listProjects() {
        return projects.map((item) => ({ ...item }));
      },
      async updateProject(id: string, data: { coverImage: string | null; body: string | null }) {
        const target = projects.find((item) => item.id === id);
        if (target) {
          target.coverImage = data.coverImage;
          target.body = data.body;
        }
      },
    },
  };
}

describe("migrate-media-keys 纯解析与参数解析", () => {
  test("识别旧格式媒体 key 并排除已分层的新格式", () => {
    expect(isLegacyMediaKey("media/2026/11/cover.jpg", "media")).toBe(true);
    expect(isLegacyMediaKey("media/2026/11/a-b_1.webp", "media")).toBe(true);
    expect(isLegacyMediaKey("media/articles/2026/11/cover.jpg", "media")).toBe(false);
    expect(isLegacyMediaKey("media/projects/2026/11/cover.jpg", "media")).toBe(false);
    expect(isLegacyMediaKey("other/2026/11/cover.jpg", "media")).toBe(false);
  });

  test("重写 Markdown 正文与封面中的旧格式 key，仅匹配本站与相对路径并跳过外链与代码块", () => {
    const markdown = [
      "![legacy](media/2026/11/one.webp)",
      "![uploads](/uploads/media/2026/10/two.webp)",
      "![cdn](https://media.lawson-codes.dev/media/2026/09/three.webp)",
      "![external](https://example.com/media/2026/08/external.webp)",
      "行内代码 `media/2026/07/inline.webp` 不应被改写。",
      "```md",
      "![示例](media/2026/06/fenced.webp)",
      "```",
      "![already](media/articles/2026/12/four.webp)",
    ].join("\n");

    const result = rewriteMediaReferences(markdown, "articles", "media", {
      mediaBaseUrl: "https://media.lawson-codes.dev",
    });
    expect(result.replacements).toEqual([
      { from: "media/2026/11/one.webp", to: "media/articles/2026/11/one.webp" },
      { from: "media/2026/10/two.webp", to: "media/articles/2026/10/two.webp" },
      { from: "media/2026/09/three.webp", to: "media/articles/2026/09/three.webp" },
    ]);
    expect(result.nextText).toContain("![legacy](media/articles/2026/11/one.webp)");
    expect(result.nextText).toContain("![uploads](/uploads/media/articles/2026/10/two.webp)");
    expect(result.nextText).toContain("![cdn](https://media.lawson-codes.dev/media/articles/2026/09/three.webp)");
    expect(result.nextText).toContain("![external](https://example.com/media/2026/08/external.webp)");
    expect(result.nextText).toContain("行内代码 `media/2026/07/inline.webp` 不应被改写。");
    expect(result.nextText).toContain("![示例](media/2026/06/fenced.webp)");
    expect(result.nextText).toContain("![already](media/articles/2026/12/four.webp)");
  });

  test("parseCliArgs 解析 --dry-run、--delete-legacy 与 --delete-orphans", () => {
    expect(parseCliArgs([])).toEqual({
      dryRun: false,
      deleteLegacy: false,
      deleteOrphans: false,
    });
    expect(parseCliArgs(["--dry-run"])).toEqual({
      dryRun: true,
      deleteLegacy: false,
      deleteOrphans: false,
    });
    expect(parseCliArgs(["--dry-run", "--delete-legacy", "--delete-orphans"])).toEqual({
      dryRun: true,
      deleteLegacy: true,
      deleteOrphans: true,
    });
  });
});

describe("migrate-media-keys 本地存储迁移", () => {
  test("dry-run 不修改文件也不写库，并列出孤儿对象", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "lawson-migrate-dry-"));
    try {
      await writeLocalObject(tempDir, "media/2026/11/article-cover.jpg", "cover-bytes");
      await writeLocalObject(tempDir, "media/2026/11/orphan.webp", "orphan-bytes");

      const db = createMemoryDb({
        articles: [
          {
            id: "a1",
            coverImageKey: "media/2026/11/article-cover.jpg",
            body: "hello",
          },
        ],
      });

      const storage = createLocalStorageDriver({ rootDir: tempDir });
      const summary = await migrateMediaKeys({
        db: db.adapter,
        storage,
        prefix: "media",
        dryRun: true,
        deleteOrphans: true,
        logger: () => {},
      });

      expect(summary.articleUpdates).toHaveLength(1);
      expect(summary.copyTasks).toEqual([
        { from: "media/2026/11/article-cover.jpg", to: "media/articles/2026/11/article-cover.jpg" },
      ]);
      expect(summary.orphanKeys).toEqual(["media/2026/11/orphan.webp"]);
      expect(summary.deletedLegacyKeys).toEqual([]);
      expect(summary.deletedOrphanKeys).toEqual([]);

      expect(db.articles[0].coverImageKey).toBe("media/2026/11/article-cover.jpg");
      expect(await existsOnDisk(join(tempDir, "media/2026/11/article-cover.jpg"))).toBe(true);
      expect(await existsOnDisk(join(tempDir, "media/articles/2026/11/article-cover.jpg"))).toBe(false);
      expect(await existsOnDisk(join(tempDir, "media/2026/11/orphan.webp"))).toBe(true);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("支持文章与作品共用同一旧 key、幂等重跑以及默认保留孤儿对象", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "lawson-migrate-local-"));
    try {
      await writeLocalObject(tempDir, "media/2026/11/shared.webp", "shared-bytes");
      await writeLocalObject(tempDir, "media/2026/11/project-cover.jpg", "proj-bytes");
      await writeLocalObject(tempDir, "media/2026/11/orphan.webp", "orphan-bytes");

      const db = createMemoryDb({
        articles: [
          {
            id: "a1",
            coverImageKey: null,
            body: "![img](media/2026/11/shared.webp)",
          },
        ],
        projects: [
          {
            id: "p1",
            coverImage: "media/2026/11/project-cover.jpg",
            body: "![shared](/uploads/media/2026/11/shared.webp)",
          },
        ],
      });

      const storage = createLocalStorageDriver({ rootDir: tempDir });
      const firstRun = await migrateMediaKeys({
        db: db.adapter,
        storage,
        prefix: "media",
        dryRun: false,
        deleteOrphans: false,
        logger: () => {},
      });

      expect(firstRun.copiedCount).toBe(3);
      // 默认保留旧路径对象，避免运行中缓存页 404 并支持安全回滚
      expect(firstRun.deletedLegacyKeys).toEqual([]);
      expect(firstRun.orphanKeys).toEqual(["media/2026/11/orphan.webp"]);
      expect(firstRun.deletedOrphanKeys).toEqual([]);

      expect(db.articles[0].body).toBe("![img](media/articles/2026/11/shared.webp)");
      expect(db.projects[0].coverImage).toBe("media/projects/2026/11/project-cover.jpg");
      expect(db.projects[0].body).toBe("![shared](/uploads/media/projects/2026/11/shared.webp)");

      expect(await readFile(join(tempDir, "media/articles/2026/11/shared.webp"), "utf8")).toBe("shared-bytes");
      expect(await readFile(join(tempDir, "media/projects/2026/11/shared.webp"), "utf8")).toBe("shared-bytes");
      expect(await readFile(join(tempDir, "media/projects/2026/11/project-cover.jpg"), "utf8")).toBe("proj-bytes");
      expect(await existsOnDisk(join(tempDir, "media/2026/11/shared.webp"))).toBe(true);
      expect(await existsOnDisk(join(tempDir, "media/2026/11/orphan.webp"))).toBe(true);

      // 幂等重跑 + 显式 --delete-orphans 清理孤儿与不再被引用的旧对象
      const secondRun = await migrateMediaKeys({
        db: db.adapter,
        storage,
        prefix: "media",
        dryRun: false,
        deleteOrphans: true,
        logger: () => {},
      });

      expect(secondRun.copiedCount).toBe(0);
      expect(secondRun.articleUpdates).toHaveLength(0);
      expect(secondRun.projectUpdates).toHaveLength(0);
      expect(secondRun.deletedOrphanKeys).toEqual([
        "media/2026/11/orphan.webp",
        "media/2026/11/project-cover.jpg",
        "media/2026/11/shared.webp",
      ]);
      expect(await existsOnDisk(join(tempDir, "media/2026/11/orphan.webp"))).toBe(false);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("源对象缺失时不改写对应数据库字段，仅更新已就绪的对象引用", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "lawson-migrate-missing-"));
    try {
      await writeLocalObject(tempDir, "media/2026/11/ok.webp", "ok-bytes");

      const db = createMemoryDb({
        articles: [
          {
            id: "a1",
            coverImageKey: "media/2026/11/missing-cover.jpg",
            body: "![ok](media/2026/11/ok.webp)\n![miss](media/2026/11/missing-body.webp)",
          },
          {
            id: "a2",
            coverImageKey: "media/2026/11/only-missing.jpg",
            body: "plain text",
          },
        ],
      });

      const storage = createLocalStorageDriver({ rootDir: tempDir });
      const summary = await migrateMediaKeys({
        db: db.adapter,
        storage,
        prefix: "media",
        dryRun: false,
        logger: () => {},
      });

      expect(summary.copiedCount).toBe(1);
      expect(summary.missingSources.sort()).toEqual([
        "media/2026/11/missing-body.webp",
        "media/2026/11/missing-cover.jpg",
        "media/2026/11/only-missing.jpg",
      ]);
      expect(summary.articleUpdates).toHaveLength(1);
      expect(db.articles[0].coverImageKey).toBe("media/2026/11/missing-cover.jpg");
      expect(db.articles[0].body).toBe(
        "![ok](media/articles/2026/11/ok.webp)\n![miss](media/2026/11/missing-body.webp)",
      );
      expect(db.articles[1].coverImageKey).toBe("media/2026/11/only-missing.jpg");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("migrate-media-keys COS 存储驱动", () => {
  test("通过 fake COS client 完成 getBucket、putObjectCopy 与 deleteObject（含已存在跳过复制）", async () => {
    const objects = new Map<string, string>([
      ["media/2026/11/legacy.webp", "legacy-data"],
      ["media/articles/2026/11/existing.webp", "already-there"],
      ["media/2026/11/existing.webp", "old-copy"],
      ["media/2026/11/orphan.webp", "orphan-data"],
    ]);
    const copyCalls: Array<{ Key: string; CopySource: string }> = [];
    const deleteCalls: string[] = [];

    const fakeCosClient = {
      headObject(
        params: { Bucket: string; Region: string; Key: string },
        cb: (err: unknown, data?: unknown) => void,
      ) {
        if (objects.has(params.Key)) {
          cb(null, { statusCode: 200 });
        } else {
          cb({ statusCode: 404, code: "NoSuchKey" });
        }
      },
      putObjectCopy(
        params: { Bucket: string; Region: string; Key: string; CopySource: string },
        cb: (err: unknown, data?: unknown) => void,
      ) {
        copyCalls.push({ Key: params.Key, CopySource: params.CopySource });
        const sourcePrefix = `${params.Bucket}.cos.${params.Region}.myqcloud.com/`;
        const sourceKey = decodeURIComponent(params.CopySource.slice(sourcePrefix.length));
        objects.set(params.Key, objects.get(sourceKey) ?? "");
        cb(null, { statusCode: 200 });
      },
      getBucket(
        params: { Bucket: string; Region: string; Prefix: string; Marker?: string },
        cb: (err: unknown, data?: unknown) => void,
      ) {
        const contents = [...objects.keys()]
          .filter((key) => key.startsWith(params.Prefix))
          .map((key) => ({ Key: key }));
        cb(null, { Contents: contents, IsTruncated: "false" });
      },
      deleteObject(
        params: { Bucket: string; Region: string; Key: string },
        cb: (err: unknown, data?: unknown) => void,
      ) {
        deleteCalls.push(params.Key);
        objects.delete(params.Key);
        cb(null, { statusCode: 204 });
      },
    };

    const db = createMemoryDb({
      articles: [
        {
          id: "a1",
          coverImageKey: "media/2026/11/existing.webp",
          body: "![x](media/2026/11/legacy.webp)",
        },
      ],
    });

    const storage = createCosStorageDriver({
      bucket: "lawson-media-1250000000",
      region: "na-siliconvalley",
      client: fakeCosClient,
    });

    const summary = await migrateMediaKeys({
      db: db.adapter,
      storage,
      prefix: "media",
      dryRun: false,
      deleteLegacy: true,
      deleteOrphans: true,
      logger: () => {},
    });

    expect(summary.copiedCount).toBe(1);
    expect(summary.skippedCopies).toBe(1);
    expect(copyCalls).toEqual([
      {
        Key: "media/articles/2026/11/legacy.webp",
        CopySource: "lawson-media-1250000000.cos.na-siliconvalley.myqcloud.com/media/2026/11/legacy.webp",
      },
    ]);
    expect(db.articles[0].coverImageKey).toBe("media/articles/2026/11/existing.webp");
    expect(db.articles[0].body).toBe("![x](media/articles/2026/11/legacy.webp)");
    expect(deleteCalls.sort()).toEqual([
      "media/2026/11/existing.webp",
      "media/2026/11/legacy.webp",
      "media/2026/11/orphan.webp",
    ]);
  });
});
