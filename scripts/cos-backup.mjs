import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import COS from "cos-nodejs-sdk-v5";

export const DEFAULT_BACKUP_REGION = "na-siliconvalley";
export const DEFAULT_BACKUP_PREFIX = "lawson-website/postgres";

export function sanitizeBackupPrefix(prefix) {
  const cleaned = (prefix ?? DEFAULT_BACKUP_PREFIX)
    .trim()
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  return cleaned || DEFAULT_BACKUP_PREFIX;
}

export function buildBackupObjectKey(fileName, prefix = DEFAULT_BACKUP_PREFIX) {
  const safeName = basename(fileName).trim();
  if (!safeName || safeName === "." || safeName === "..") {
    throw new Error("备份文件名无效");
  }
  return `${sanitizeBackupPrefix(prefix)}/${safeName}`;
}

/** @param {Record<string, string | undefined>} [env] */
export function resolveCosBackupConfig(env = process.env) {
  const bucket = env.COS_BACKUP_BUCKET?.trim() ?? "";
  if (!bucket) {
    return null;
  }

  const secretId = env.COS_BACKUP_SECRET_ID?.trim() ?? "";
  const secretKey = env.COS_BACKUP_SECRET_KEY?.trim() ?? "";
  if (!secretId || !secretKey) {
    throw new Error("已配置 COS_BACKUP_BUCKET，但缺少 COS_BACKUP_SECRET_ID 或 COS_BACKUP_SECRET_KEY");
  }

  return {
    bucket,
    region: (env.COS_BACKUP_REGION?.trim() || DEFAULT_BACKUP_REGION),
    prefix: sanitizeBackupPrefix(env.COS_BACKUP_PREFIX),
    secretId,
    secretKey,
  };
}

export function createCosClient(config) {
  return new COS({
    SecretId: config.secretId,
    SecretKey: config.secretKey,
  });
}

export async function uploadBackupFile({ filePath, config, client = createCosClient(config) }) {
  const fileStat = await stat(filePath);
  if (!fileStat.isFile() || fileStat.size <= 0) {
    throw new Error(`备份文件无效或为空：${filePath}`);
  }

  const key = buildBackupObjectKey(filePath, config.prefix);
  await new Promise((resolve, reject) => {
    client.putObject(
      {
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
        Body: createReadStream(filePath),
        ContentLength: fileStat.size,
      },
      (error, data) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(data);
      },
    );
  });

  return { bucket: config.bucket, region: config.region, key, size: fileStat.size };
}

export async function downloadBackupFile({
  fileName,
  outputPath,
  config,
  client = createCosClient(config),
}) {
  const key = buildBackupObjectKey(fileName, config.prefix);
  await mkdir(dirname(outputPath), { recursive: true });

  await new Promise((resolve, reject) => {
    client.getObject(
      {
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
        Output: createWriteStream(outputPath),
      },
      (error, data) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(data);
      },
    );
  });

  return { bucket: config.bucket, region: config.region, key, outputPath };
}

export async function listBackupFiles({ config, maxKeys = 20, client = createCosClient(config) }) {
  const prefix = `${config.prefix}/`;
  const result = await new Promise((resolve, reject) => {
    client.getBucket(
      {
        Bucket: config.bucket,
        Region: config.region,
        Prefix: prefix,
        MaxKeys: maxKeys,
      },
      (error, data) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(data);
      },
    );
  });

  const contents = Array.isArray(result?.Contents) ? result.Contents : [];
  return contents
    .map((item) => ({
      key: item.Key,
      name: basename(item.Key),
      size: Number(item.Size ?? 0),
      lastModified: item.LastModified ?? "",
    }))
    .sort((a, b) => b.name.localeCompare(a.name));
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const config = resolveCosBackupConfig(process.env);
  if (!config) {
    console.log("未配置 COS_BACKUP_BUCKET，跳过 COS 操作");
    return;
  }

  if (command === "upload") {
    const filePath = args[0];
    if (!filePath) {
      throw new Error("用法：node scripts/cos-backup.mjs upload <本地备份文件路径>");
    }
    const result = await uploadBackupFile({ filePath, config });
    console.log(`已上传到 cos://${result.bucket}/${result.key}`);
    return;
  }

  if (command === "download") {
    const [fileName, outputPath] = args;
    if (!fileName || !outputPath) {
      throw new Error("用法：node scripts/cos-backup.mjs download <备份文件名> <保存路径>");
    }
    const result = await downloadBackupFile({ fileName, outputPath, config });
    console.log(`已从 cos://${result.bucket}/${result.key} 下载到 ${result.outputPath}`);
    return;
  }

  if (command === "list") {
    const files = await listBackupFiles({ config });
    if (files.length === 0) {
      console.log(`cos://${config.bucket}/${config.prefix}/ 下暂无备份文件`);
      return;
    }
    for (const file of files) {
      console.log(`${file.name}\t${file.size}B\t${file.lastModified}`);
    }
    return;
  }

  throw new Error("未知子命令，仅支持：upload | download | list");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
