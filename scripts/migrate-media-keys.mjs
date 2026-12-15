import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import COS from "cos-nodejs-sdk-v5";
import pg from "pg";

export const DEFAULT_MEDIA_PREFIX = "media";
export const DEFAULT_COS_REGION = "na-siliconvalley";

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function sanitizePrefix(prefix) {
  const cleaned = (prefix ?? DEFAULT_MEDIA_PREFIX).trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned || !/^[a-z0-9][a-z0-9/_-]*$/i.test(cleaned) || cleaned.includes("..")) {
    return DEFAULT_MEDIA_PREFIX;
  }
  return cleaned;
}

export function isLegacyMediaKey(key, prefix = DEFAULT_MEDIA_PREFIX) {
  const safePrefix = sanitizePrefix(prefix);
  const pattern = new RegExp(
    `^${escapeRegExp(safePrefix)}/(\\d{4})/(\\d{2})/([a-z0-9][a-z0-9._-]*\\.[a-z0-9]{2,8})$`,
    "i",
  );
  return pattern.test(key.trim());
}

export function toScopedMediaKey(legacyKey, scope, prefix = DEFAULT_MEDIA_PREFIX) {
  if (scope !== "articles" && scope !== "projects") {
    throw new Error(`非法的媒体 scope：${scope}`);
  }
  const safePrefix = sanitizePrefix(prefix);
  if (!isLegacyMediaKey(legacyKey, safePrefix)) {
    throw new Error(`非法的旧格式媒体 key：${legacyKey}`);
  }
  return `${safePrefix}/${scope}/${legacyKey.slice(safePrefix.length + 1)}`;
}

/**
 * 重写文本或字段值中的旧格式媒体 key（`{prefix}/{YYYY}/{MM}/{filename}`），
 * 不匹配已经包含 `articles/` 或 `projects/` 的新格式。
 */
export function rewriteMediaReferences(text, scope, prefix = DEFAULT_MEDIA_PREFIX) {
  if (!text) {
    return { nextText: text, replacements: [] };
  }

  const safePrefix = sanitizePrefix(prefix);
  const pattern = new RegExp(
    `(?<![a-z0-9_-])(${escapeRegExp(safePrefix)}/\\d{4}/\\d{2}/[a-z0-9][a-z0-9._-]*\\.[a-z0-9]{2,8})(?![a-z0-9._-])`,
    "gi",
  );

  const replacements = [];
  const nextText = text.replace(pattern, (matched) => {
    const target = toScopedMediaKey(matched, scope, safePrefix);
    replacements.push({ from: matched, to: target });
    return target;
  });

  return { nextText, replacements };
}

export function parseCliArgs(argv) {
  let dryRun = false;
  let deleteOrphans = false;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--delete-orphans") {
      deleteOrphans = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "用法：node scripts/migrate-media-keys.mjs [--dry-run] [--delete-orphans]\n" +
          "  --dry-run         仅打印待迁移记录、对象与孤儿文件，不写库也不改存储\n" +
          "  --delete-orphans  删除旧路径下未被任何文章或作品引用的孤儿对象",
      );
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  return { dryRun, deleteOrphans };
}

function resolveSafeLocalPath(rootDir, key) {
  const resolvedRoot = resolve(rootDir);
  const resolvedTarget = resolve(resolvedRoot, key);
  if (!resolvedTarget.startsWith(`${resolvedRoot}/`)) {
    throw new Error(`非法的本地存储路径：${key}`);
  }
  return resolvedTarget;
}

async function collectFilesRecursively(dirPath) {
  let entries;
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const files = [];
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFilesRecursively(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

export function createLocalStorageDriver({ rootDir }) {
  const resolvedRoot = resolve(rootDir);

  return {
    name: "local",
    async exists(key) {
      const targetPath = resolveSafeLocalPath(resolvedRoot, key);
      try {
        const info = await stat(targetPath);
        return info.isFile();
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
          return false;
        }
        throw error;
      }
    },
    async copy(sourceKey, targetKey) {
      const sourcePath = resolveSafeLocalPath(resolvedRoot, sourceKey);
      const targetPath = resolveSafeLocalPath(resolvedRoot, targetKey);
      await mkdir(dirname(targetPath), { recursive: true });
      await copyFile(sourcePath, targetPath);
    },
    async listLegacyKeys(prefix) {
      const safePrefix = sanitizePrefix(prefix);
      const prefixDir = resolveSafeLocalPath(resolvedRoot, safePrefix);
      const allFiles = await collectFilesRecursively(prefixDir);
      return allFiles
        .map((filePath) => relative(resolvedRoot, filePath).split("\\").join("/"))
        .filter((key) => isLegacyMediaKey(key, safePrefix))
        .sort();
    },
    async deleteObject(key) {
      const targetPath = resolveSafeLocalPath(resolvedRoot, key);
      await rm(targetPath, { force: true });
    },
  };
}

function callCos(fn, params) {
  return new Promise((resolvePromise, reject) => {
    fn(params, (error, data) => {
      if (error) reject(error);
      else resolvePromise(data);
    });
  });
}

function encodeCosCopySourceKey(key) {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function createCosStorageDriver({ bucket, region = DEFAULT_COS_REGION, client }) {
  return {
    name: "cos",
    async exists(key) {
      try {
        await callCos(client.headObject.bind(client), {
          Bucket: bucket,
          Region: region,
          Key: key,
        });
        return true;
      } catch (error) {
        const statusCode = typeof error === "object" && error !== null && "statusCode" in error ? error.statusCode : undefined;
        const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
        if (statusCode === 404 || code === "NoSuchKey" || code === "NotFound") {
          return false;
        }
        throw error;
      }
    },
    async copy(sourceKey, targetKey) {
      await callCos(client.putObjectCopy.bind(client), {
        Bucket: bucket,
        Region: region,
        Key: targetKey,
        CopySource: `${bucket}.cos.${region}.myqcloud.com/${encodeCosCopySourceKey(sourceKey)}`,
      });
    },
    async listLegacyKeys(prefix) {
      const safePrefix = sanitizePrefix(prefix);
      const legacyKeys = [];
      let marker;

      while (true) {
        const result = await callCos(client.getBucket.bind(client), {
          Bucket: bucket,
          Region: region,
          Prefix: `${safePrefix}/`,
          MaxKeys: 1000,
          ...(marker ? { Marker: marker } : {}),
        });
        const contents = Array.isArray(result?.Contents) ? result.Contents : [];
        for (const item of contents) {
          if (typeof item?.Key === "string" && isLegacyMediaKey(item.Key, safePrefix)) {
            legacyKeys.push(item.Key);
          }
        }
        const isTruncated = result?.IsTruncated === true || result?.IsTruncated === "true";
        if (!isTruncated || !result?.NextMarker) {
          break;
        }
        marker = result.NextMarker;
      }

      return [...new Set(legacyKeys)].sort();
    },
    async deleteObject(key) {
      await callCos(client.deleteObject.bind(client), {
        Bucket: bucket,
        Region: region,
        Key: key,
      });
    },
  };
}

export function createPgDatabaseAdapter(client) {
  return {
    async listArticles() {
      const result = await client.query('SELECT id, "coverImageKey", body FROM "Article" ORDER BY id ASC');
      return result.rows;
    },
    async updateArticle(id, data) {
      await client.query(
        'UPDATE "Article" SET "coverImageKey" = $1, body = $2, "updatedAt" = NOW() WHERE id = $3',
        [data.coverImageKey, data.body, id],
      );
    },
    async listProjects() {
      const result = await client.query('SELECT id, "coverImage", body FROM "Project" ORDER BY id ASC');
      return result.rows;
    },
    async updateProject(id, data) {
      await client.query(
        'UPDATE "Project" SET "coverImage" = $1, body = $2, "updatedAt" = NOW() WHERE id = $3',
        [data.coverImage, data.body, id],
      );
    },
  };
}

function resolveStorageDriverFromEnv(env = process.env) {
  const explicit = env.MEDIA_DRIVER?.trim().toLowerCase();
  const isCos =
    explicit === "cos" ||
    (explicit !== "local" && Boolean(env.COS_BUCKET && env.COS_SECRET_ID && env.COS_SECRET_KEY));

  if (isCos) {
    const bucket = env.COS_BUCKET?.trim() ?? "";
    const region = env.COS_REGION?.trim() || DEFAULT_COS_REGION;
    const secretId = env.COS_SECRET_ID?.trim() ?? "";
    const secretKey = env.COS_SECRET_KEY?.trim() ?? "";
    if (!bucket || !secretId || !secretKey) {
      throw new Error("COS 驱动缺少 COS_BUCKET、COS_SECRET_ID 或 COS_SECRET_KEY");
    }
    const client = new COS({ SecretId: secretId, SecretKey: secretKey });
    return createCosStorageDriver({ bucket, region, client });
  }

  const configuredRoot = env.MEDIA_LOCAL_ROOT?.trim();
  const rootDir = configuredRoot ? resolve(configuredRoot) : join(process.cwd(), "public", "uploads");
  return createLocalStorageDriver({ rootDir });
}

export async function migrateMediaKeys({
  db,
  storage,
  prefix = DEFAULT_MEDIA_PREFIX,
  dryRun = false,
  deleteOrphans = false,
  logger = console.log,
}) {
  const safePrefix = sanitizePrefix(prefix);
  const articles = await db.listArticles();
  const projects = await db.listProjects();

  const copyTaskMap = new Map();
  const targetsBySource = new Map();
  const referencedLegacyKeys = new Set();

  const recordReplacement = ({ from, to }) => {
    referencedLegacyKeys.add(from);
    copyTaskMap.set(`${from}::${to}`, { from, to });
    const targets = targetsBySource.get(from) ?? new Set();
    targets.add(to);
    targetsBySource.set(from, targets);
  };

  const articleUpdates = [];
  for (const article of articles) {
    const coverResult = rewriteMediaReferences(article.coverImageKey ?? "", "articles", safePrefix);
    const bodyResult = rewriteMediaReferences(article.body ?? "", "articles", safePrefix);
    const nextCover = article.coverImageKey === null ? null : coverResult.nextText;
    const nextBody = bodyResult.nextText;

    for (const item of [...coverResult.replacements, ...bodyResult.replacements]) {
      recordReplacement(item);
    }

    if (nextCover !== article.coverImageKey || nextBody !== article.body) {
      articleUpdates.push({
        id: article.id,
        coverImageKey: nextCover,
        body: nextBody,
      });
    }
  }

  const projectUpdates = [];
  for (const project of projects) {
    const coverResult = rewriteMediaReferences(project.coverImage ?? "", "projects", safePrefix);
    const bodyResult = rewriteMediaReferences(project.body ?? "", "projects", safePrefix);
    const nextCover = project.coverImage === null ? null : coverResult.nextText;
    const nextBody = project.body === null ? null : bodyResult.nextText;

    for (const item of [...coverResult.replacements, ...bodyResult.replacements]) {
      recordReplacement(item);
    }

    if (nextCover !== project.coverImage || nextBody !== project.body) {
      projectUpdates.push({
        id: project.id,
        coverImage: nextCover,
        body: nextBody,
      });
    }
  }

  const copyTasks = [...copyTaskMap.values()].sort((a, b) =>
    `${a.from}:${a.to}`.localeCompare(`${b.from}:${b.to}`),
  );

  let copiedCount = 0;
  let skippedCopies = 0;
  const missingSources = [];
  const verifiedTargets = new Set();

  if (!dryRun) {
    for (const task of copyTasks) {
      if (await storage.exists(task.to)) {
        skippedCopies += 1;
        verifiedTargets.add(`${task.from}::${task.to}`);
        continue;
      }
      if (!(await storage.exists(task.from))) {
        missingSources.push(task.from);
        logger(`[WARN] 源对象不存在，跳过复制：${task.from} -> ${task.to}`);
        continue;
      }
      await storage.copy(task.from, task.to);
      copiedCount += 1;
      verifiedTargets.add(`${task.from}::${task.to}`);
    }

    for (const update of articleUpdates) {
      await db.updateArticle(update.id, {
        coverImageKey: update.coverImageKey,
        body: update.body,
      });
    }
    for (const update of projectUpdates) {
      await db.updateProject(update.id, {
        coverImage: update.coverImage,
        body: update.body,
      });
    }
  }

  const storageLegacyKeys = await storage.listLegacyKeys(safePrefix);
  const storageLegacySet = new Set(storageLegacyKeys);
  const orphanKeys = storageLegacyKeys.filter((key) => !referencedLegacyKeys.has(key));

  const deletedLegacyKeys = [];
  const deletedOrphanKeys = [];

  if (!dryRun) {
    const migratedSources = [...referencedLegacyKeys]
      .filter((sourceKey) => storageLegacySet.has(sourceKey))
      .sort();

    for (const sourceKey of migratedSources) {
      const targets = [...(targetsBySource.get(sourceKey) ?? [])];
      const allTargetsReady = targets.every((targetKey) =>
        verifiedTargets.has(`${sourceKey}::${targetKey}`),
      );
      if (!allTargetsReady) {
        logger(`[WARN] 目标对象未全部就绪，保留旧对象：${sourceKey}`);
        continue;
      }
      await storage.deleteObject(sourceKey);
      deletedLegacyKeys.push(sourceKey);
    }

    if (deleteOrphans) {
      for (const orphanKey of orphanKeys) {
        await storage.deleteObject(orphanKey);
        deletedOrphanKeys.push(orphanKey);
      }
    }
  }

  logger(
    `[migrate-media-keys] driver=${storage.name} dryRun=${dryRun} deleteOrphans=${deleteOrphans} ` +
      `articles=${articleUpdates.length} projects=${projectUpdates.length} ` +
      `copied=${copiedCount} skipped=${skippedCopies} deletedLegacy=${deletedLegacyKeys.length} ` +
      `orphans=${orphanKeys.length} deletedOrphans=${deletedOrphanKeys.length}`,
  );
  if (orphanKeys.length > 0) {
    logger(`[migrate-media-keys] 孤儿旧对象清单 (${orphanKeys.length}): ${orphanKeys.join(", ")}`);
  }

  return {
    dryRun,
    deleteOrphans,
    prefix: safePrefix,
    driver: storage.name,
    articleUpdates,
    projectUpdates,
    copyTasks,
    copiedCount,
    skippedCopies,
    missingSources: [...new Set(missingSources)],
    deletedLegacyKeys,
    orphanKeys,
    deletedOrphanKeys,
  };
}

async function main() {
  const { config: loadDotenv } = await import("dotenv");
  loadDotenv();

  const { dryRun, deleteOrphans } = parseCliArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("缺少 DATABASE_URL 环境变量");
  }

  const storage = resolveStorageDriverFromEnv(process.env);
  const prefix = sanitizePrefix(process.env.COS_MEDIA_PREFIX);
  const pgClient = new pg.Client({ connectionString: databaseUrl });
  await pgClient.connect();

  try {
    await migrateMediaKeys({
      db: createPgDatabaseAdapter(pgClient),
      storage,
      prefix,
      dryRun,
      deleteOrphans,
    });
  } finally {
    await pgClient.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
