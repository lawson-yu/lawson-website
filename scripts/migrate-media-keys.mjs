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

function normalizeMediaBaseUrl(baseUrl) {
  const trimmed = (baseUrl ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return trimmed;
}

function updateFenceState(line, currentFence) {
  const trimmed = line.trimStart();
  const match = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
  if (!match) {
    return { nextFence: currentFence, isFenceLine: false };
  }
  const marker = match[1];
  const char = marker[0];
  const length = marker.length;
  if (!currentFence) {
    return { nextFence: { char, length }, isFenceLine: true };
  }
  if (currentFence.char === char && length >= currentFence.length && (match[2] ?? "").trim() === "") {
    return { nextFence: null, isFenceLine: true };
  }
  return { nextFence: currentFence, isFenceLine: false };
}

function rewriteSegmentOutsideInlineCode(line, replaceFn) {
  let result = "";
  let cursor = 0;
  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      let tickCount = 1;
      while (i + tickCount < line.length && line[i + tickCount] === "`") {
        tickCount += 1;
      }
      const closer = "`".repeat(tickCount);
      const closeIndex = line.indexOf(closer, i + tickCount);
      if (closeIndex !== -1) {
        if (i > cursor) {
          result += replaceFn(line.slice(cursor, i));
        }
        const endIndex = closeIndex + tickCount;
        result += line.slice(i, endIndex);
        cursor = endIndex;
        i = endIndex;
        continue;
      }
      i += tickCount;
      continue;
    }
    i += 1;
  }
  if (cursor < line.length) {
    result += replaceFn(line.slice(cursor));
  }
  return result;
}

/**
 * 重写文本或字段值中的旧格式媒体 key（`{prefix}/{YYYY}/{MM}/{filename}`），
 * 仅匹配裸相对 key、`/uploads/{prefix}/...` 或配置的本站 `mediaBaseUrl`，
 * 自动跳过围栏代码块、行内代码、第三方外链与已分层的路径。
 */
export function rewriteMediaReferences(text, scope, prefix = DEFAULT_MEDIA_PREFIX, options = {}) {
  if (!text) {
    return { nextText: text, replacements: [] };
  }

  const safePrefix = sanitizePrefix(prefix);
  const mediaBaseUrl = normalizeMediaBaseUrl(options.mediaBaseUrl);
  const allowedKeys = options.allowedKeys ?? null;

  const prefixAlternatives = ["/uploads/"];
  if (mediaBaseUrl) {
    prefixAlternatives.unshift(`${escapeRegExp(mediaBaseUrl)}/`);
  }
  const optionalHostOrUploadPrefix = `(?:${prefixAlternatives.join("|")})?`;
  const pattern = new RegExp(
    `(?<![a-z0-9._/:-])(${optionalHostOrUploadPrefix})(${escapeRegExp(safePrefix)}/\\d{4}/\\d{2}/[a-z0-9][a-z0-9._-]*\\.[a-z0-9]{2,8})(?![a-z0-9._-])`,
    "gi",
  );

  const replacements = [];
  const replaceSegment = (segment) =>
    segment.replace(pattern, (fullMatch, leadingPrefix, legacyKey) => {
      if (allowedKeys && !allowedKeys.has(legacyKey)) {
        return fullMatch;
      }
      const target = toScopedMediaKey(legacyKey, scope, safePrefix);
      replacements.push({ from: legacyKey, to: target });
      return `${leadingPrefix}${target}`;
    });

  const lines = text.split("\n");
  let fence = null;
  const nextLines = lines.map((line) => {
    const fenceResult = updateFenceState(line, fence);
    fence = fenceResult.nextFence;
    if (fenceResult.isFenceLine || fence) {
      return line;
    }
    return rewriteSegmentOutsideInlineCode(line, replaceSegment);
  });

  return { nextText: nextLines.join("\n"), replacements };
}

export function parseCliArgs(argv) {
  let dryRun = false;
  let deleteLegacy = false;
  let deleteOrphans = false;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--delete-legacy") {
      deleteLegacy = true;
    } else if (arg === "--delete-orphans") {
      deleteOrphans = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "用法：node scripts/migrate-media-keys.mjs [--dry-run] [--delete-legacy] [--delete-orphans]\n" +
          "  --dry-run         仅打印待迁移记录、对象与孤儿文件，不写库也不改存储\n" +
          "  --delete-legacy   迁移确认并失效页面缓存后，显式删除已复制完成的旧路径对象（默认保留以防缓存 404 及支持回滚）\n" +
          "  --delete-orphans  删除旧路径下未被任何文章或作品引用的孤儿对象",
      );
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  return { dryRun, deleteLegacy, deleteOrphans };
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
  mediaBaseUrl = "",
  dryRun = false,
  deleteLegacy = false,
  deleteOrphans = false,
  logger = console.log,
}) {
  const safePrefix = sanitizePrefix(prefix);
  const rewriteOptions = { mediaBaseUrl };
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

  const plannedArticleUpdates = [];
  for (const article of articles) {
    const coverResult = rewriteMediaReferences(article.coverImageKey ?? "", "articles", safePrefix, rewriteOptions);
    const bodyResult = rewriteMediaReferences(article.body ?? "", "articles", safePrefix, rewriteOptions);
    const nextCover = article.coverImageKey === null ? null : coverResult.nextText;
    const nextBody = bodyResult.nextText;

    for (const item of [...coverResult.replacements, ...bodyResult.replacements]) {
      recordReplacement(item);
    }

    if (nextCover !== article.coverImageKey || nextBody !== article.body) {
      plannedArticleUpdates.push({
        id: article.id,
        coverImageKey: nextCover,
        body: nextBody,
      });
    }
  }

  const plannedProjectUpdates = [];
  for (const project of projects) {
    const coverResult = rewriteMediaReferences(project.coverImage ?? "", "projects", safePrefix, rewriteOptions);
    const bodyResult = rewriteMediaReferences(project.body ?? "", "projects", safePrefix, rewriteOptions);
    const nextCover = project.coverImage === null ? null : coverResult.nextText;
    const nextBody = project.body === null ? null : bodyResult.nextText;

    for (const item of [...coverResult.replacements, ...bodyResult.replacements]) {
      recordReplacement(item);
    }

    if (nextCover !== project.coverImage || nextBody !== project.body) {
      plannedProjectUpdates.push({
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
  const readyKeysByScope = {
    articles: new Set(),
    projects: new Set(),
  };

  let articleUpdates = plannedArticleUpdates;
  let projectUpdates = plannedProjectUpdates;

  if (!dryRun) {
    for (const task of copyTasks) {
      const scope = task.to.startsWith(`${safePrefix}/projects/`) ? "projects" : "articles";
      if (await storage.exists(task.to)) {
        skippedCopies += 1;
        verifiedTargets.add(`${task.from}::${task.to}`);
        readyKeysByScope[scope].add(task.from);
        continue;
      }
      if (!(await storage.exists(task.from))) {
        missingSources.push(task.from);
        logger(`[WARN] 源对象不存在，跳过复制并保留数据库原路径：${task.from} -> ${task.to}`);
        continue;
      }
      await storage.copy(task.from, task.to);
      copiedCount += 1;
      verifiedTargets.add(`${task.from}::${task.to}`);
      readyKeysByScope[scope].add(task.from);
    }

    articleUpdates = [];
    for (const article of articles) {
      const coverResult = rewriteMediaReferences(article.coverImageKey ?? "", "articles", safePrefix, {
        mediaBaseUrl,
        allowedKeys: readyKeysByScope.articles,
      });
      const bodyResult = rewriteMediaReferences(article.body ?? "", "articles", safePrefix, {
        mediaBaseUrl,
        allowedKeys: readyKeysByScope.articles,
      });
      const nextCover = article.coverImageKey === null ? null : coverResult.nextText;
      const nextBody = bodyResult.nextText;
      if (nextCover !== article.coverImageKey || nextBody !== article.body) {
        articleUpdates.push({ id: article.id, coverImageKey: nextCover, body: nextBody });
        await db.updateArticle(article.id, {
          coverImageKey: nextCover,
          body: nextBody,
        });
      }
    }

    projectUpdates = [];
    for (const project of projects) {
      const coverResult = rewriteMediaReferences(project.coverImage ?? "", "projects", safePrefix, {
        mediaBaseUrl,
        allowedKeys: readyKeysByScope.projects,
      });
      const bodyResult = rewriteMediaReferences(project.body ?? "", "projects", safePrefix, {
        mediaBaseUrl,
        allowedKeys: readyKeysByScope.projects,
      });
      const nextCover = project.coverImage === null ? null : coverResult.nextText;
      const nextBody = project.body === null ? null : bodyResult.nextText;
      if (nextCover !== project.coverImage || nextBody !== project.body) {
        projectUpdates.push({ id: project.id, coverImage: nextCover, body: nextBody });
        await db.updateProject(project.id, {
          coverImage: nextCover,
          body: nextBody,
        });
      }
    }
  }

  const storageLegacyKeys = await storage.listLegacyKeys(safePrefix);
  const storageLegacySet = new Set(storageLegacyKeys);
  const orphanKeys = storageLegacyKeys.filter((key) => !referencedLegacyKeys.has(key));

  const deletedLegacyKeys = [];
  const deletedOrphanKeys = [];

  if (!dryRun) {
    if (deleteLegacy) {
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
    }

    if (deleteOrphans) {
      for (const orphanKey of orphanKeys) {
        await storage.deleteObject(orphanKey);
        deletedOrphanKeys.push(orphanKey);
      }
    }
  }

  logger(
    `[migrate-media-keys] driver=${storage.name} dryRun=${dryRun} deleteLegacy=${deleteLegacy} deleteOrphans=${deleteOrphans} ` +
      `articles=${articleUpdates.length} projects=${projectUpdates.length} ` +
      `copied=${copiedCount} skipped=${skippedCopies} deletedLegacy=${deletedLegacyKeys.length} ` +
      `orphans=${orphanKeys.length} deletedOrphans=${deletedOrphanKeys.length}`,
  );
  if (orphanKeys.length > 0) {
    logger(`[migrate-media-keys] 孤儿旧对象清单 (${orphanKeys.length}): ${orphanKeys.join(", ")}`);
  }

  return {
    dryRun,
    deleteLegacy,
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

  const { dryRun, deleteLegacy, deleteOrphans } = parseCliArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("缺少 DATABASE_URL 环境变量");
  }

  const storage = resolveStorageDriverFromEnv(process.env);
  const prefix = sanitizePrefix(process.env.COS_MEDIA_PREFIX);
  const mediaBaseUrl =
    process.env.MEDIA_PUBLIC_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL?.trim() ||
    "";
  const pgClient = new pg.Client({ connectionString: databaseUrl });
  await pgClient.connect();

  try {
    await migrateMediaKeys({
      db: createPgDatabaseAdapter(pgClient),
      storage,
      prefix,
      mediaBaseUrl,
      dryRun,
      deleteLegacy,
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
