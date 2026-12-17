import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import COS from "cos-nodejs-sdk-v5";
import sharp, { type Metadata } from "sharp";
import {
  IMAGE_CONTENT_TYPES,
  MAX_MEDIA_UPLOAD_BYTES,
  SUPPORTED_IMAGE_FORMATS,
} from "@/lib/media-constraints";
import { isSafeMediaKey, resolveMediaUrl } from "@/lib/media-url";

export { MAX_MEDIA_UPLOAD_BYTES };

export type MediaKind = "cover" | "body";
export type MediaScope = "articles" | "projects";
export type MediaDriver = "local" | "cos";

export const COVER_WIDTH = 1200;
export const COVER_HEIGHT = 630;
export const BODY_MAX_EDGE = 1600;
export const DEFAULT_COS_REGION = "na-siliconvalley";
export const DEFAULT_MEDIA_PREFIX = "media";

const MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";

export type MediaErrorCode =
  | "multipartRequired"
  | "fileTooLarge"
  | "invalidKind"
  | "invalidScope"
  | "fileRequired"
  | "unreadableImage"
  | "formatUnsupported"
  | "storageCredentialsMissing"
  | "bucketMissing"
  | "invalidMediaPath"
  | "authServiceUnavailable"
  | "signInRequired"
  | "siteOwnerOnly"
  | "uploadFailed";

export class MediaValidationError extends Error {
  readonly status: number;
  readonly code: MediaErrorCode;

  constructor(code: MediaErrorCode, status = 400) {
    super(code);
    this.name = "MediaValidationError";
    this.status = status;
    this.code = code;
  }
}

export type NormalizedImage = {
  buffer: Buffer;
  contentType: "image/jpeg" | "image/webp" | "image/gif";
  extension: "jpg" | "webp" | "gif";
  width: number;
  height: number;
  size: number;
};

export type CosPutObjectClient = {
  putObject(params: {
    Bucket: string;
    Region: string;
    Key: string;
    Body: Buffer;
    ContentType: string;
    CacheControl: string;
  }): Promise<unknown>;
};

export type MediaStorageObject = {
  key: string;
  body: Buffer;
  contentType: "image/jpeg" | "image/webp" | "image/gif";
  cacheControl: string;
};

export type MediaStorageAdapter = {
  putObject(object: MediaStorageObject): Promise<void>;
};

export type StoreUploadedImageOptions = {
  scope?: MediaScope;
  prefix?: string;
  mediaBaseUrl?: string;
  storage?: MediaStorageAdapter;
  now?: Date;
};

export type StoredMediaResult = {
  key: string;
  url: string;
  contentType: "image/jpeg" | "image/webp" | "image/gif";
  width: number;
  height: number;
  size: number;
};

export function getDefaultLocalUploadRoot(): string {
  const configuredRoot = process.env.MEDIA_LOCAL_ROOT?.trim();
  return configuredRoot ? resolve(/*turbopackIgnore: true*/ configuredRoot) : join(process.cwd(), "public", "uploads");
}

export function resolveMediaDriver(explicit?: MediaDriver): MediaDriver {
  if (explicit) return explicit;
  const env = process.env.MEDIA_DRIVER?.trim().toLowerCase();
  if (env === "cos") return "cos";
  if (env === "local") return "local";
  return process.env.COS_BUCKET && process.env.COS_SECRET_ID && process.env.COS_SECRET_KEY
    ? "cos"
    : "local";
}

function sanitizePrefix(prefix: string | undefined): string {
  const cleaned = (prefix ?? DEFAULT_MEDIA_PREFIX).trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned || !/^[a-z0-9][a-z0-9/_-]*$/i.test(cleaned) || cleaned.includes("..")) {
    return DEFAULT_MEDIA_PREFIX;
  }
  return cleaned;
}

export async function normalizeUploadedImage(
  input: Buffer,
  kind: string,
): Promise<NormalizedImage> {
  if (kind !== "cover" && kind !== "body") {
    throw new MediaValidationError("invalidKind", 400);
  }
  if (!input.byteLength) {
    throw new MediaValidationError("fileRequired", 400);
  }
  if (input.byteLength > MAX_MEDIA_UPLOAD_BYTES) {
    throw new MediaValidationError("fileTooLarge", 413);
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(input, { failOn: "error" }).metadata();
  } catch {
    throw new MediaValidationError("unreadableImage", 400);
  }

  if (!metadata.format || !SUPPORTED_IMAGE_FORMATS.has(metadata.format)) {
    throw new MediaValidationError("formatUnsupported", 400);
  }

  if (metadata.format === "gif") {
    return {
      buffer: input,
      contentType: "image/gif",
      extension: "gif",
      width: metadata.width!,
      height: metadata.pageHeight ?? metadata.height!,
      size: input.byteLength,
    };
  }

  // .rotate() 按 EXIF 方向矫正像素，输出时默认剥离 EXIF 隐私元数据。
  if (kind === "cover") {
    const { data, info } = await sharp(input)
      .rotate()
      .resize(COVER_WIDTH, COVER_HEIGHT, { fit: "cover", position: "centre" })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });

    return {
      buffer: data,
      contentType: "image/jpeg",
      extension: "jpg",
      width: info.width,
      height: info.height,
      size: data.byteLength,
    };
  }

  const { data, info } = await sharp(input)
    .rotate()
    .resize({
      width: BODY_MAX_EDGE,
      height: BODY_MAX_EDGE,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    contentType: "image/webp",
    extension: "webp",
    width: info.width,
    height: info.height,
    size: data.byteLength,
  };
}

export function normalizeMediaScope(value: string | undefined): MediaScope {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "articles";
  if (trimmed === "articles" || trimmed === "projects") return trimmed;
  throw new MediaValidationError("invalidScope", 400);
}

function createMediaKey(
  extension: "jpg" | "webp" | "gif",
  prefix: string,
  scope: MediaScope,
  now: Date,
): string {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${prefix}/${scope}/${year}/${month}/${randomUUID()}.${extension}`;
}

function createCosClient(): CosPutObjectClient {
  const secretId = process.env.COS_SECRET_ID?.trim();
  const secretKey = process.env.COS_SECRET_KEY?.trim();
  if (!secretId || !secretKey) {
    throw new MediaValidationError("storageCredentialsMissing", 500);
  }
  const cos = new COS({ SecretId: secretId, SecretKey: secretKey });
  return {
    putObject(params) {
      return new Promise((resolvePromise, reject) => {
        cos.putObject(params, (error, data) => {
          if (error) reject(error);
          else resolvePromise(data);
        });
      });
    },
  };
}

/**
 * 创建本地文件系统媒体存储适配器，将归一化后的图片写入指定根目录。
 */
export function createLocalMediaStorageAdapter(options: { rootDir?: string } = {}): MediaStorageAdapter {
  const rootDir = resolve(/*turbopackIgnore: true*/ options.rootDir ?? getDefaultLocalUploadRoot());
  return {
    async putObject({ key, body }) {
      const targetPath = resolve(/*turbopackIgnore: true*/ rootDir, key);
      if (!targetPath.startsWith(`${rootDir}/`) && targetPath !== rootDir) {
        throw new MediaValidationError("invalidMediaPath", 400);
      }
      await mkdir(/*turbopackIgnore: true*/ dirname(targetPath), { recursive: true });
      await writeFile(/*turbopackIgnore: true*/ targetPath, body);
    },
  };
}

/**
 * 创建腾讯云 COS 媒体存储适配器。
 */
export function createCosMediaStorageAdapter(
  options: {
    client?: CosPutObjectClient;
    bucket?: string;
    region?: string;
  } = {},
): MediaStorageAdapter {
  const bucket = (options.bucket ?? process.env.COS_BUCKET ?? "").trim();
  const region = (options.region ?? process.env.COS_REGION ?? DEFAULT_COS_REGION).trim();
  if (!bucket) {
    throw new MediaValidationError("bucketMissing", 500);
  }
  const client = options.client ?? createCosClient();
  return {
    async putObject({ key, body, contentType, cacheControl }) {
      await client.putObject({
        Bucket: bucket,
        Region: region,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      });
    },
  };
}

export function createDefaultMediaStorageAdapter(driver?: MediaDriver): MediaStorageAdapter {
  return resolveMediaDriver(driver) === "cos"
    ? createCosMediaStorageAdapter()
    : createLocalMediaStorageAdapter();
}

export async function storeUploadedImage(
  input: Buffer,
  kind: string,
  options: StoreUploadedImageOptions = {},
): Promise<StoredMediaResult> {
  const normalized = await normalizeUploadedImage(input, kind);
  const scope = normalizeMediaScope(options.scope);
  const prefix = sanitizePrefix(options.prefix ?? process.env.COS_MEDIA_PREFIX);
  const key = createMediaKey(normalized.extension, prefix, scope, options.now ?? new Date());
  const storage = options.storage ?? createDefaultMediaStorageAdapter();

  await storage.putObject({
    key,
    body: normalized.buffer,
    contentType: normalized.contentType,
    cacheControl: MEDIA_CACHE_CONTROL,
  });

  const url = resolveMediaUrl(key, { mediaBaseUrl: options.mediaBaseUrl }) ?? `/uploads/${key}`;
  return {
    key,
    url,
    contentType: normalized.contentType,
    width: normalized.width,
    height: normalized.height,
    size: normalized.size,
  };
}

/**
 * 安全读取本地 uploads 目录下的文件，防止路径穿越。
 */
export async function readLocalMediaFile(
  key: string,
  localRootDir = getDefaultLocalUploadRoot(),
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!isSafeMediaKey(key)) return null;

  const rootDir = resolve(/*turbopackIgnore: true*/ localRootDir);
  const targetPath = resolve(/*turbopackIgnore: true*/ rootDir, key);
  if (!targetPath.startsWith(`${rootDir}/`)) return null;

  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  const contentType = IMAGE_CONTENT_TYPES[ext];
  if (!contentType) return null;

  try {
    const buffer = await readFile(/*turbopackIgnore: true*/ targetPath);
    return { buffer, contentType };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}
