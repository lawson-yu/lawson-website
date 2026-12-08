import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import {
  createSessionAuth,
  startIsolatedApp,
  type IsolatedAppHandle,
} from "./fixtures/isolated-app";

const AUTH_SECRET = "lawson-issue-45-media-http-test-secret-32-bytes";
const OWNER_EMAIL = "owner45@example.test";
const VISITOR_EMAIL = "visitor45@example.test";
const OWNER_SESSION_TOKEN = `owner-session-${randomUUID()}`;
const VISITOR_SESSION_TOKEN = `visitor-session-${randomUUID()}`;

async function createPngBuffer(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 16, g: 130, b: 190, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

test.describe("生产模式媒体上传、处理、公开访问与移动端编辑", { tag: ["@prod"] }, () => {
  test.describe.configure({ mode: "serial" });

  let app: IsolatedAppHandle;
  let mediaDirectory: string;
  let ownerAuth: Awaited<ReturnType<typeof createSessionAuth>>;
  let visitorAuth: Awaited<ReturnType<typeof createSessionAuth>>;
  const uploadedKeys: string[] = [];

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    mediaDirectory = await mkdtemp(join(tmpdir(), "lawson-media-http-"));
    ownerAuth = await createSessionAuth(OWNER_SESSION_TOKEN, AUTH_SECRET);
    visitorAuth = await createSessionAuth(VISITOR_SESSION_TOKEN, AUTH_SECRET);

    app = await startIsolatedApp({
      dirPrefix: "lawson-media-45-test-",
      projectPrefix: "lawson-test-45",
      mode: "production",
      authSecret: AUTH_SECRET,
      adminEmails: OWNER_EMAIL,
      extraEnv: {
        MEDIA_DRIVER: "local",
        MEDIA_LOCAL_ROOT: mediaDirectory,
        MEDIA_PUBLIC_BASE_URL: "",
        MEDIA_BASE_URL: "",
      },
      seed: async ({ db }) => {
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await db.query(
          `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
           VALUES ($1, 'Owner 45', $2, true, NOW(), NOW()),
                  ($3, 'Visitor 45', $4, true, NOW(), NOW())`,
          ["owner-45", OWNER_EMAIL, "visitor-45", VISITOR_EMAIL],
        );
        await db.query(
          `INSERT INTO "session" ("id", "expiresAt", "token", "createdAt", "updatedAt", "userId")
           VALUES ($1, $2, $3, NOW(), NOW(), 'owner-45'),
                  ($4, $2, $5, NOW(), NOW(), 'visitor-45')`,
          ["sess-owner-45", expiresAt, OWNER_SESSION_TOKEN, "sess-visitor-45", VISITOR_SESSION_TOKEN],
        );
        await db.query(`INSERT INTO "Tag" ("id", "name") VALUES ('tag-45-ai', 'AI')`);
      },
    });
  });

  test.afterAll(async () => {
    try {
      await app?.stop();
    } finally {
      for (const key of uploadedKeys) {
        await rm(join(mediaDirectory, key), { force: true }).catch(() => undefined);
      }
      if (mediaDirectory) {
        await rm(mediaDirectory, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  });

  test("文章编辑时上传封面有等待和失败反馈，并保留已填写内容", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies([ownerAuth.playwrightCookie(app.origin)]);
    const page = await context.newPage();
    let release: (() => void) | undefined;

    try {
      await page.goto(`${app.origin}/admin/articles/new`);
      await page.getByLabel("标题", { exact: true }).fill("保留的标题");
      await page.getByLabel("文章网址").fill("first-address");
      await page.getByRole("button", { name: "发布文章" }).click();

      const confirmation = page.getByRole("alertdialog");
      await expect(
        confirmation.getByText("确认首次发布到 /articles/first-address 吗？"),
      ).toBeVisible();
      await confirmation.getByRole("button", { name: "取消" }).click();
      await expect(page.getByLabel("文章网址")).toHaveValue("first-address");

      await page.getByLabel("正文语言").focus();
      await page.keyboard.press("Enter");
      await page.getByRole("option", { name: "English" }).click();
      await expect(page.getByLabel("正文语言")).toHaveText(/English/);

      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/api/admin/media", async (route) => {
        await waiting;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "上传失败，请重试" }),
        });
      });

      await page.getByLabel("选择封面图片文件").setInputFiles({
        name: "cover.png",
        mimeType: "image/png",
        buffer: await createPngBuffer(10, 10),
      });
      await expect(page.getByRole("status").getByText("上传中…")).toBeVisible();
      release?.();
      await expect(page.getByRole("alert").getByText("上传失败，请重试")).toBeVisible();
      await expect(page.getByLabel("标题", { exact: true })).toHaveValue("保留的标题");
    } finally {
      release?.();
      await context.close();
    }
  });

  test("上传接口严格校验站长权限、格式、用途与体积上限", async ({ request }) => {
    const png = await createPngBuffer(400, 300);

    // 未登录 -> 401
    const unauth = await request.post(`${app.origin}/api/admin/media`, {
      multipart: {
        kind: "cover",
        file: { name: "sample.png", mimeType: "image/png", buffer: png },
      },
    });
    expect(unauth.status()).toBe(401);

    // 非站长 -> 403
    const forbidden = await request.post(`${app.origin}/api/admin/media`, {
      headers: { cookie: visitorAuth.cookieHeader },
      multipart: {
        kind: "cover",
        file: { name: "sample.png", mimeType: "image/png", buffer: png },
      },
    });
    expect(forbidden.status()).toBe(403);

    // 非法格式 SVG -> 400
    const svgResp = await request.post(`${app.origin}/api/admin/media`, {
      headers: { cookie: ownerAuth.cookieHeader },
      multipart: {
        kind: "body",
        file: {
          name: "bad.svg",
          mimeType: "image/svg+xml",
          buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
        },
      },
    });
    expect(svgResp.status()).toBe(400);

    // 非法 kind -> 400
    const badKind = await request.post(`${app.origin}/api/admin/media`, {
      headers: { cookie: ownerAuth.cookieHeader },
      multipart: {
        kind: "unknown",
        file: { name: "sample.png", mimeType: "image/png", buffer: png },
      },
    });
    expect(badKind.status()).toBe(400);

    // 超 10MB -> 413
    const bigBuffer = Buffer.alloc(10 * 1024 * 1024 + 1024);
    const tooLarge = await request.post(`${app.origin}/api/admin/media`, {
      headers: { cookie: ownerAuth.cookieHeader },
      multipart: {
        kind: "body",
        file: { name: "huge.png", mimeType: "image/png", buffer: bigBuffer },
      },
    });
    expect(tooLarge.status()).toBe(413);

    // 流式分块无 content-length 超限 -> 413
    const chunk = new Uint8Array(64 * 1024);
    const chunkedTooLarge = await fetch(`${app.origin}/api/admin/media`, {
      method: "POST",
      headers: {
        cookie: ownerAuth.cookieHeader,
        "content-type": "multipart/form-data; boundary=oversized",
      },
      body: new ReadableStream({
        start(controller) {
          for (let index = 0; index < 165; index += 1) controller.enqueue(chunk);
          controller.close();
        },
      }),
      // @ts-expect-error Node fetch 流式请求体需声明 duplex: "half"
      duplex: "half",
    });
    expect(chunkedTooLarge.status).toBe(413);
  });

  test("上传封面与正文图、公开展示、默认图回退、ADR 0006 元数据与收录边界全链路验证", async ({
    page,
    request,
  }) => {
    // 1. 站长上传封面 (1200x630 JPEG) 与正文图 (最长边 1600 WebP)
    const coverResp = await request.post(`${app.origin}/api/admin/media`, {
      headers: { cookie: ownerAuth.cookieHeader },
      multipart: {
        kind: "cover",
        file: {
          name: "cover.png",
          mimeType: "image/png",
          buffer: await createPngBuffer(2200, 1400),
        },
      },
    });
    expect(coverResp.status()).toBe(201);
    const coverData = (await coverResp.json()) as { key: string; url: string };
    uploadedKeys.push(coverData.key);
    expect(coverData.key).toMatch(/^media\/\d{4}\/\d{2}\/[a-f0-9-]+\.jpg$/);
    expect(coverData.url).toBe(`/uploads/${coverData.key}`);

    const coverGet = await request.get(`${app.origin}${coverData.url}`);
    expect(coverGet.status()).toBe(200);
    expect(coverGet.headers()["content-type"]).toBe("image/jpeg");
    const coverMeta = await sharp(await coverGet.body()).metadata();
    expect(coverMeta.format).toBe("jpeg");
    expect(coverMeta.width).toBe(1200);
    expect(coverMeta.height).toBe(630);

    const bodyResp = await request.post(`${app.origin}/api/admin/media`, {
      headers: { cookie: ownerAuth.cookieHeader },
      multipart: {
        kind: "body",
        file: {
          name: "diagram.png",
          mimeType: "image/png",
          buffer: await createPngBuffer(2000, 1000),
        },
      },
    });
    expect(bodyResp.status()).toBe(201);
    const bodyData = (await bodyResp.json()) as { key: string; url: string };
    uploadedKeys.push(bodyData.key);
    expect(bodyData.key).toMatch(/^media\/\d{4}\/\d{2}\/[a-f0-9-]+\.webp$/);

    const bodyGet = await request.get(`${app.origin}${bodyData.url}`);
    expect(bodyGet.status()).toBe(200);
    expect(bodyGet.headers()["content-type"]).toBe("image/webp");
    const bodyMeta = await sharp(await bodyGet.body()).metadata();
    expect(bodyMeta.format).toBe("webp");
    expect(bodyMeta.width).toBe(1600);
    expect(bodyMeta.height).toBe(800);

    // 路径穿越被拒绝
    const traversal = await request.get(`${app.origin}/uploads/..%2Fpackage.json`);
    expect(traversal.status()).toBe(404);

    // 站点默认分享图可访问且为 1200x630 PNG
    const ogDefault = await request.get(`${app.origin}/og-default.png`);
    expect(ogDefault.status()).toBe(200);
    expect(ogDefault.headers()["content-type"]).toBe("image/png");
    const ogMeta = await sharp(await ogDefault.body()).metadata();
    expect(ogMeta.width).toBe(1200);
    expect(ogMeta.height).toBe(630);

    // 2. 写入带图/无图文章与带图/无图站内项目，验证公开页面展示与 SEO 元数据
    await app.db.query(
      `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "coverImageKey", "searchText", "status", "firstPublishedAt", "createdAt", "updatedAt")
       VALUES
         ('art-45-en', 'media-en-article', 'English Media Article', 'Testing cover and inline image.', 'en', $1, $2, 'English Media Article', 'PUBLISHED', '2026-11-25T00:00:00Z', NOW(), NOW()),
         ('art-45-zh-nocover', 'media-zh-nocover', '无封面中文文章', '测试默认列表图与默认分享图。', 'zh', '## 小节\n\n纯文字内容。', NULL, '无封面中文文章', 'PUBLISHED', '2026-11-24T00:00:00Z', NOW(), NOW())`,
      [`## Architecture\n\n![System Diagram](${bodyData.key})`, coverData.key],
    );
    await app.db.query(`INSERT INTO "_ArticleToTag" ("A", "B") VALUES ('art-45-en', 'tag-45-ai')`);
    await app.db.query(
      `INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "cardTarget", "status", "coverImage", "firstPublishedAt", "createdAt", "updatedAt")
       VALUES
         ('proj-45-with-media', 'proj-with-media', 'Media Project', 'Project with cover and inline image.', '开发工具', $1, 'en', 'INTERNAL', 'PUBLISHED', $2, '2026-11-25T00:00:00Z', NOW(), NOW()),
         ('proj-45-nocover', 'proj-no-cover', '无封面作品', '用于验证作品默认列表图与默认分享图。', '开源项目', '## 简介\n\n无封面正文。', 'zh', 'INTERNAL', 'PUBLISHED', NULL, '2026-11-24T00:00:00Z', NOW(), NOW())`,
      [`## Showcase\n\n![Project Screenshot](${bodyData.key})`, coverData.key],
    );

    // 3. 验证中文界面打开英文正文文章：html lang=zh，article lang=en，canonical/x-default=en，og:locale=en_US，og:image=封面绝对地址
    await page.goto(`${app.origin}/zh/articles/media-en-article`);
    await expect(page.locator("html")).toHaveAttribute("lang", "zh");
    await expect(page.locator("article")).toHaveAttribute("lang", "en");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${app.origin}/en/articles/media-en-article`,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="zh"]')).toHaveAttribute(
      "href",
      `${app.origin}/zh/articles/media-en-article`,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      "href",
      `${app.origin}/en/articles/media-en-article`,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
      "href",
      `${app.origin}/en/articles/media-en-article`,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${app.origin}${coverData.url}`,
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "en_US");
    await expect(page.locator(`img[src="${coverData.url}"]`)).toBeVisible();
    await expect(page.locator(`img[src="${bodyData.url}"]`)).toBeVisible();

    // 4. 无封面文章：列表展示默认列表图，详情分享图回退 /og-default.png
    await page.goto(`${app.origin}/zh/articles`);
    await expect(
      page.locator('img[src="/images/prototype/article-list/fragment.webp"]').first(),
    ).toBeVisible();
    expect(
      (await page.locator('meta[name="robots"]').getAttribute("content")) ?? "",
    ).not.toMatch(/noindex/i);

    await page.goto(`${app.origin}/en/articles/media-zh-nocover`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${app.origin}/zh/articles/media-zh-nocover`,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${app.origin}/og-default.png`,
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "zh_CN");

    // 5. 站内项目详情：带封面+正文图 & 无封面默认列表图/默认分享图
    await page.goto(`${app.origin}/zh/projects`);
    await expect(
      page.getByRole("link", { name: /无封面作品/ }).locator(".works-card__cover"),
    ).toHaveCSS("background-image", /\/images\/prototype\/article-list\/fragment\.webp/);
    await expect(
      page.getByRole("link", { name: /Media Project/ }).locator(".works-card__cover"),
    ).toHaveCSS("background-image", new RegExp(coverData.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    expect(
      (await page.locator('meta[name="robots"]').getAttribute("content")) ?? "",
    ).not.toMatch(/noindex/i);

    await page.goto(`${app.origin}/zh/projects/proj-with-media`);
    await expect(page.locator("html")).toHaveAttribute("lang", "zh");
    await expect(page.locator("article")).toHaveAttribute("lang", "en");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${app.origin}/en/projects/proj-with-media`,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
      "href",
      `${app.origin}/en/projects/proj-with-media`,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="zh"]')).toHaveAttribute(
      "href",
      `${app.origin}/zh/projects/proj-with-media`,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      "href",
      `${app.origin}/en/projects/proj-with-media`,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${app.origin}${coverData.url}`,
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "en_US");
    await expect(page.locator(`img[src="${coverData.url}"]`)).toBeVisible();
    await expect(page.locator(`img[src="${bodyData.url}"]`)).toBeVisible();

    await page.goto(`${app.origin}/en/projects/proj-no-cover`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${app.origin}/zh/projects/proj-no-cover`,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${app.origin}/og-default.png`,
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "zh_CN");

    // 6. 筛选与加载状态地址不作为独立收录目标
    await page.goto(`${app.origin}/zh/articles?tag=tag-45-ai`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/i);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${app.origin}/zh/articles`,
    );

    await page.goto(`${app.origin}/zh/articles?limit=12`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/i);

    // 7. 首页、robots.txt 与 sitemap.xml
    await page.goto(`${app.origin}/zh`);
    expect(
      (await page.locator('meta[name="robots"]').getAttribute("content")) ?? "",
    ).not.toMatch(/noindex/i);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `${app.origin}/zh`);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${app.origin}/og-default.png`,
    );

    const robotsTxt = await (await request.get(`${app.origin}/robots.txt`)).text();
    expect(robotsTxt).toMatch(/Disallow: \/admin/i);
    expect(robotsTxt).toMatch(/Sitemap:/i);

    const sitemapXml = await (await request.get(`${app.origin}/sitemap.xml`)).text();
    expect(sitemapXml).toContain(`${app.origin}/en/articles/media-en-article`);
    expect(sitemapXml).toContain(`${app.origin}/en/projects/proj-with-media`);
    expect(sitemapXml).toContain(`${app.origin}/zh/articles`);
    expect(sitemapXml).toContain(`${app.origin}/zh/projects`);
  });

  test("移动端新建并发布外链作品，上传等待及失败保留表单", async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies([ownerAuth.playwrightCookie(app.origin)]);
    const page = await context.newPage();
    let release: (() => void) | undefined;

    try {
      await page.goto(`${app.origin}/admin/projects`);
      await page.getByRole("link", { name: "新建作品" }).click();
      await page.locator('input[name="name"]').fill("移动端外链验收作品");
      await page.locator('textarea[name="description"]').fill("移动端创建的外链作品");
      await page.getByLabel("类型", { exact: true }).click();
      await page.getByRole("option", { name: "实验项目" }).click();
      await page.getByLabel("卡片主入口").click();
      await page.getByRole("option", { name: "外部页面" }).click();
      await page.locator('input[name="slug"]').fill("mobile-external-acceptance");
      await page.getByLabel("外部访问地址").fill("https://example.com/mobile-work");

      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/api/admin/media", async (route) => {
        await waiting;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "上传失败，请重试" }),
        });
      });

      await page.getByLabel("选择封面图片文件").setInputFiles({
        name: "cover.png",
        mimeType: "image/png",
        buffer: await createPngBuffer(10, 10),
      });
      await expect(page.getByRole("status").getByText("上传中…")).toBeVisible();
      release?.();
      await expect(page.getByRole("alert").getByText("上传失败，请重试")).toBeVisible();
      await expect(page.locator('input[name="name"]')).toHaveValue("移动端外链验收作品");

      await page.getByRole("button", { name: "保存草稿" }).click();
      await expect(page.getByRole("button", { name: "确认地址并发布" })).toBeVisible({
        timeout: 20_000,
      });
      await page.getByRole("button", { name: "确认地址并发布" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "确认" }).click();

      await expect
        .poll(
          async () => {
            const { rows } = await app.db.query<{
              status: string;
              cardTarget: string;
              url: string | null;
            }>('SELECT "status", "cardTarget", "url" FROM "Project" WHERE "slug" = $1', [
              "mobile-external-acceptance",
            ]);
            return rows[0] ?? null;
          },
          { timeout: 20_000 },
        )
        .toEqual({
          status: "PUBLISHED",
          cardTarget: "EXTERNAL",
          url: "https://example.com/mobile-work",
        });

      await page.goto(`${app.origin}/zh/projects`);
      const link = page.getByRole("link", { name: /移动端外链验收作品/ });
      await expect(link).toHaveAttribute("href", "https://example.com/mobile-work");
    } finally {
      release?.();
      await context.close();
      await app.db.query('DELETE FROM "Project" WHERE "slug" = $1', [
        "mobile-external-acceptance",
      ]);
    }
  });
});
