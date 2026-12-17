import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { MAX_MEDIA_UPLOAD_BYTES } from "@/lib/media-constraints";
import {
  DEFAULT_CARD_COVER_PATH,
  DEFAULT_OG_IMAGE_PATH,
  isSafeMediaKey,
  resolveAbsoluteMediaUrl,
  resolveMediaUrl,
} from "@/lib/media-url";
import {
  createCosMediaStorageAdapter,
  createLocalMediaStorageAdapter,
  MediaValidationError,
  normalizeMediaScope,
  normalizeUploadedImage,
  readLocalMediaFile,
  storeUploadedImage,
  type CosPutObjectClient,
} from "@/server/media";

async function createPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 24, g: 120, b: 196, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

async function expectMediaValidationError(run: () => Promise<unknown>, status: number) {
  try {
    await run();
    expect.unreachable("预期抛出 MediaValidationError");
  } catch (error) {
    expect(error).toBeInstanceOf(MediaValidationError);
    expect((error as MediaValidationError).status).toBe(status);
  }
}

describe("媒体路径安全与 URL 解析", () => {
  test("校验合法相对 key 并拒绝路径穿越和危险协议", () => {
    expect(isSafeMediaKey("media/2026/11/sample.webp")).toBe(true);
    expect(isSafeMediaKey("media/2026/11/cover.jpg")).toBe(true);
    expect(isSafeMediaKey("media/articles/2026/12/sample.webp")).toBe(true);
    expect(isSafeMediaKey("media/projects/2026/12/cover.jpg")).toBe(true);
    expect(isSafeMediaKey("../etc/passwd")).toBe(false);
    expect(isSafeMediaKey("media/../../secret.txt")).toBe(false);
    expect(isSafeMediaKey("/etc/passwd")).toBe(false);
    expect(isSafeMediaKey("media\\windows.jpg")).toBe(false);
    expect(isSafeMediaKey("javascript:alert(1)")).toBe(false);
    expect(isSafeMediaKey("data:image/png;base64,abc")).toBe(false);
    expect(isSafeMediaKey("")).toBe(false);
  });

  test("本地与 COS 模式下正确拼接公开媒体地址与绝对地址", () => {
    expect(DEFAULT_CARD_COVER_PATH).toBe("/images/default-card-cover.webp");
    expect(DEFAULT_OG_IMAGE_PATH).toBe("/og-default.png");

    expect(resolveMediaUrl("media/2026/11/a.webp", { mediaBaseUrl: "" })).toBe(
      "/uploads/media/2026/11/a.webp",
    );
    expect(
      resolveMediaUrl("media/2026/11/a.webp", { mediaBaseUrl: "https://media.lawson-codes.dev/" }),
    ).toBe("https://media.lawson-codes.dev/media/2026/11/a.webp");
    expect(
      resolveMediaUrl("/images/prototype/article-list/fragment.webp", {
        mediaBaseUrl: "https://media.lawson-codes.dev",
      }),
    ).toBe("/images/prototype/article-list/fragment.webp");
    expect(resolveMediaUrl("../secret.png")).toBeNull();

    expect(
      resolveAbsoluteMediaUrl("media/2026/11/cover.jpg", {
        siteOrigin: "https://lawson-codes.dev",
        mediaBaseUrl: "",
      }),
    ).toBe("https://lawson-codes.dev/uploads/media/2026/11/cover.jpg");
    expect(
      resolveAbsoluteMediaUrl("media/2026/11/cover.jpg", {
        siteOrigin: "https://lawson-codes.dev",
        mediaBaseUrl: "https://media.lawson-codes.dev",
      }),
    ).toBe("https://media.lawson-codes.dev/media/2026/11/cover.jpg");
  });
});

describe("sharp 图片归一化与输入校验", () => {
  test("GIF 上传保留原始内容和动画", async () => {
    const input = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).gif().toBuffer();
    for (const kind of ["cover", "body"]) {
      const result = await normalizeUploadedImage(input, kind);
      expect(result.contentType).toBe("image/gif");
      expect(result.extension).toBe("gif");
      expect(result.buffer).toEqual(input);
    }
  });

  test("封面归一化为 1200x630 JPEG", async () => {
    const input = await createPng(2400, 1600);
    const result = await normalizeUploadedImage(input, "cover");

    expect(result.contentType).toBe("image/jpeg");
    expect(result.extension).toBe("jpg");
    expect(result.width).toBe(1200);
    expect(result.height).toBe(630);

    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(630);
  });

  test("正文图按最长边 1600 等比归一化为 WebP，小图不放大", async () => {
    const large = await createPng(2400, 1200);
    const largeResult = await normalizeUploadedImage(large, "body");
    expect(largeResult.contentType).toBe("image/webp");
    expect(largeResult.extension).toBe("webp");
    expect(largeResult.width).toBe(1600);
    expect(largeResult.height).toBe(800);

    const small = await createPng(640, 480);
    const smallResult = await normalizeUploadedImage(small, "body");
    expect(smallResult.contentType).toBe("image/webp");
    expect(smallResult.width).toBe(640);
    expect(smallResult.height).toBe(480);
  });

  test("拒绝非法格式、超限体积和非法用途", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await expectMediaValidationError(() => normalizeUploadedImage(svg, "body"), 400);

    const oversized = Buffer.alloc(MAX_MEDIA_UPLOAD_BYTES + 1);
    await expectMediaValidationError(() => normalizeUploadedImage(oversized, "cover"), 413);

    const valid = await createPng(400, 400);
    await expectMediaValidationError(() => normalizeUploadedImage(valid, "avatar"), 400);
  });

  test("normalizeMediaScope 校验与默认回退", async () => {
    expect(normalizeMediaScope(undefined)).toBe("articles");
    expect(normalizeMediaScope("")).toBe("articles");
    expect(normalizeMediaScope("   ")).toBe("articles");
    expect(normalizeMediaScope("articles")).toBe("articles");
    expect(normalizeMediaScope(" projects ")).toBe("projects");

    await expectMediaValidationError(async () => normalizeMediaScope("users"), 400);
  });
});

describe("本地与硅谷 COS 存储驱动", () => {
  test("local 驱动落盘相对 key 并可安全读取", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "lawson-media-local-"));
    try {
      const input = await createPng(800, 600);
      const uploaded = await storeUploadedImage(input, "cover", {
        storage: createLocalMediaStorageAdapter({ rootDir: tempDir }),
        mediaBaseUrl: "",
        now: new Date("2026-11-26T00:00:00Z"),
      });

      expect(uploaded.key).toMatch(/^media\/articles\/2026\/11\/[a-f0-9-]+\.jpg$/);
      expect(uploaded.url).toBe(`/uploads/${uploaded.key}`);
      expect(uploaded.width).toBe(1200);
      expect(uploaded.height).toBe(630);

      const diskBytes = await readFile(join(tempDir, uploaded.key));
      expect(diskBytes.byteLength).toBeGreaterThan(0);

      const loaded = await readLocalMediaFile(uploaded.key, tempDir);
      expect(loaded?.contentType).toBe("image/jpeg");
      expect(loaded?.buffer.byteLength).toBe(diskBytes.byteLength);

      const blocked = await readLocalMediaFile("../package.json", tempDir);
      expect(blocked).toBeNull();
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("cos 驱动向硅谷桶写入对象并返回自定义域名 URL", async () => {
    const calls: Array<Parameters<CosPutObjectClient["putObject"]>[0]> = [];
    const fakeCosClient: CosPutObjectClient = {
      async putObject(params) {
        calls.push(params);
        return { statusCode: 200 };
      },
    };
    const input = await createPng(2000, 1000);
    const uploaded = await storeUploadedImage(input, "body", {
      scope: "projects",
      prefix: "media",
      storage: createCosMediaStorageAdapter({
        client: fakeCosClient,
        bucket: "lawson-media-1250000000",
        region: "na-siliconvalley",
      }),
      mediaBaseUrl: "https://media.lawson-codes.dev",
      now: new Date("2026-11-26T00:00:00Z"),
    });

    expect(uploaded.key).toMatch(/^media\/projects\/2026\/11\/[a-f0-9-]+\.webp$/);
    expect(uploaded.url).toBe(`https://media.lawson-codes.dev/${uploaded.key}`);
    expect(calls).toHaveLength(1);
    expect(calls[0].Bucket).toBe("lawson-media-1250000000");
    expect(calls[0].Region).toBe("na-siliconvalley");
    expect(calls[0].Key).toBe(uploaded.key);
    expect(calls[0].ContentType).toBe("image/webp");
    expect(calls[0].CacheControl).toBe("public, max-age=31536000, immutable");
    expect(Buffer.isBuffer(calls[0].Body)).toBe(true);
  });

  test("存储适配器校验缺失 bucket 与非法本地路径", async () => {
    const originalBucket = process.env.COS_BUCKET;
    delete process.env.COS_BUCKET;
    try {
      await expectMediaValidationError(async () => createCosMediaStorageAdapter({ bucket: "" }), 500);
    } finally {
      if (originalBucket === undefined) delete process.env.COS_BUCKET;
      else process.env.COS_BUCKET = originalBucket;
    }

    const tempDir = await mkdtemp(join(tmpdir(), "lawson-media-adapter-"));
    try {
      const adapter = createLocalMediaStorageAdapter({ rootDir: tempDir });
      await expectMediaValidationError(
        () =>
          adapter.putObject({
            key: "../escape.jpg",
            body: Buffer.from("x"),
            contentType: "image/jpeg",
            cacheControl: "public, max-age=31536000, immutable",
          }),
        400,
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
