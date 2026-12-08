import { randomUUID } from "node:crypto";
import { devices, expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { runDemoSeed, startIsolatedE2EServer, type IsolatedE2EServer } from "./isolated-server";

const slug = "mobile-qa-long-project";
const title = "PortableReadingWorkbenchForLongUninterruptedProjectTitlesAcrossMobileBrowsers".repeat(2);
const cover = "/images/services/frontend.webp";
const detailUrl = "https://projects-qa.example/visit";

async function assertPageWidth(page: Page, width: number) {
  const sizes = await page.evaluate(() => [
    document.documentElement.clientWidth,
    document.documentElement.scrollWidth,
  ]);
  expect(sizes, "页面须保持视口宽度").toEqual([width, width]);
}

async function assertExternalPopup(context: BrowserContext, page: Page, link: Locator, target: string) {
  await context.route(target, (route) =>
    route.fulfill({
      contentType: "text/plain; charset=utf-8",
      body: "作品访问入口",
    }),
  );
  const original = page.url();
  expect(await link.getAttribute("target")).toBe("_blank");
  expect(await link.getAttribute("rel")).toMatch(/\bnoopener\b/);
  const [popup] = await Promise.all([page.waitForEvent("popup"), link.tap()]);
  await popup.waitForURL(target);
  expect(await popup.locator("body").innerText()).toBe("作品访问入口");
  expect(page.url()).toBe(original);
  await popup.close();
}

function toTestUseOptions(
  device: (typeof devices)[string],
  viewport: { width: number; height: number },
) {
  const options: Partial<(typeof devices)[string]> & { reducedMotion: "reduce" } = {
    ...device,
    viewport,
    reducedMotion: "reduce",
  };
  // browserName 由 playwright.config.ts 的 project 决定，describe 级别不传 defaultBrowserType。
  delete options.defaultBrowserType;
  return options;
}

const mobileProfiles = [
  {
    deviceName: "Pixel 7",
    expectedBrowser: "chromium" as const,
    tags: ["@mobile"],
    width: 390,
    height: 844,
    useOptions: toTestUseOptions(devices["Pixel 7"], { width: 390, height: 844 }),
  },
  {
    deviceName: "iPhone SE",
    expectedBrowser: "webkit" as const,
    tags: ["@mobile", "@webkit"],
    width: 320,
    height: 568,
    useOptions: toTestUseOptions(devices["iPhone SE"], { width: 320, height: 568 }),
  },
] as const;

for (const profile of mobileProfiles) {
  test.describe(`${profile.deviceName} 移动端作品流程`, { tag: [...profile.tags] }, () => {
    test.use(profile.useOptions);

    let app: IsolatedE2EServer | undefined;

    test.beforeAll(async () => {
      test.setTimeout(120_000);
      app = await startIsolatedE2EServer({
        dirPrefix: `lawson-projects-mobile-${profile.expectedBrowser}-`,
        projectPrefix: `lawson-proj-mob-${profile.expectedBrowser}`,
        env: {
          BETTER_AUTH_URL: "",
          BETTER_AUTH_SECRET: "",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          ADMIN_EMAILS: "",
        },
        seed: async (db, databaseUrl) => {
          runDemoSeed(databaseUrl);
          const columns = Array.from({ length: 14 }, (_, index) => `Section ${index + 1}`);
          const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
          const body = [
            "## 项目背景",
            "一段可读的正文和一张项目图片。",
            "![项目正文图](/images/services/design.webp)",
            "## 项目数据",
            [row(columns), row(columns.map(() => "---")), row(columns.map(() => "Example value"))].join("\n"),
            `\`\`\`text\n${"scrolling_code_token_".repeat(12)}\n\`\`\``,
          ].join("\n\n");
          const now = new Date();
          await db.query(
            `INSERT INTO "Project" (
               "id", "slug", "name", "description", "type", "contentLanguage",
               "cardTarget", "status", "firstPublishedAt", "url", "coverImage",
               "body", "createdAt", "updatedAt"
             ) VALUES ($1, $2, $3, $4, $5, 'zh', 'INTERNAL', 'PUBLISHED', $6, $7, $8, $9, $10, $10)
             ON CONFLICT ("slug") DO UPDATE SET
               "name" = EXCLUDED."name",
               "description" = EXCLUDED."description",
               "type" = EXCLUDED."type",
               "contentLanguage" = EXCLUDED."contentLanguage",
               "cardTarget" = EXCLUDED."cardTarget",
               "status" = EXCLUDED."status",
               "firstPublishedAt" = EXCLUDED."firstPublishedAt",
               "url" = EXCLUDED."url",
               "coverImage" = EXCLUDED."coverImage",
               "body" = EXCLUDED."body",
               "updatedAt" = EXCLUDED."updatedAt"`,
            [
              randomUUID(),
              slug,
              title,
              "面向窄视口的站内作品。 LongDescriptionToken".repeat(4),
              "界面实验",
              new Date("2030-01-01T00:00:00Z"),
              detailUrl,
              cover,
              body,
              now,
            ],
          );
        },
      });
    });

    test.afterAll(async () => {
      test.setTimeout(60_000);
      await app?.stop();
    });

    test(`${profile.deviceName} ${profile.width}×${profile.height} 的双语作品列表、详情和外链`, async ({
      browserName,
      context,
      page,
    }) => {
      test.setTimeout(90_000);
      expect(browserName).toBe(profile.expectedBrowser);
      const { origin } = app!;

      for (const [locale, browse, internal, external, visit, back] of [
        ["zh", "浏览所有作品", "查看项目详情", "外部网站（新标签页）", "访问项目", "返回作品列表"],
        ["en", "Browse all works", "View project details", "External site (opens in a new tab)", "Visit project", "Back to works"],
      ] as const) {
        const list = `${origin}/${locale}/projects`;
        const detail = `${list}/${slug}`;

        const response = await page.goto(list);
        expect(response?.status()).toBe(200);

        const card = page.locator(".works-card").filter({ hasText: title });
        const cardTitle = card.locator(".works-card__title");
        await expect(cardTitle).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await assertPageWidth(page, profile.width);
        expect(await cardTitle.innerText()).toBe(title);

        const cardGeometry = await card.evaluate((element) => {
          const titleEl = element.querySelector(".works-card__title");
          const coverEl = element.querySelector(".works-card__cover");
          const overlayEl = element.querySelector(".works-card__cover-title");
          if (!titleEl || !coverEl || !overlayEl) {
            throw new Error("缺少作品卡片内部元素");
          }
          return {
            wraps: (titleEl as HTMLElement).offsetHeight > parseFloat(getComputedStyle(titleEl).lineHeight),
            overlayFits:
              (overlayEl as HTMLElement).offsetHeight < coverEl.clientHeight &&
              coverEl.scrollHeight === coverEl.clientHeight,
            coverImage: getComputedStyle(coverEl).backgroundImage,
          };
        });
        expect(cardGeometry.wraps, "卡片完整标题应自然换行").toBe(true);
        expect(cardGeometry.overlayFits, "封面应容纳重复标题的可见部分").toBe(true);
        expect(cardGeometry.coverImage).toContain(cover);

        expect((await page.request.get(`${origin}${cover}`)).status()).toBe(200);
        const dates = await page
          .locator(".works-card time")
          .evaluateAll((times) => times.map((time) => (time as HTMLTimeElement).dateTime));
        expect(dates).toEqual([...dates].sort().reverse());

        await page.getByRole("link", { name: browse }).tap();
        await page.waitForURL(`${list}#works-grid`);
        await page.waitForFunction(() => window.scrollY > 100);
        await card.getByRole("link", { name: new RegExp(internal) }).tap();
        await page.waitForURL(detail);
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
        await assertPageWidth(page, profile.width);
        expect(await page.locator("html").getAttribute("lang")).toBe(locale);
        expect(await page.locator(".content-reading article").getAttribute("lang")).toBe("zh");

        for (const image of [
          page.locator(".content-reading__cover img"),
          page.getByRole("img", { name: "项目正文图" }),
        ]) {
          await image.scrollIntoViewIfNeeded();
          const handle = await image.elementHandle();
          expect(handle).not.toBeNull();
          await page.waitForFunction(
            (element) => {
              const img = element as HTMLImageElement;
              return img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().right <= innerWidth;
            },
            handle,
          );
        }

        for (const selector of [".project-markdown__table", ".project-markdown pre"]) {
          const block = page.locator(selector);
          await block.focus();
          expect(await block.evaluate((el) => document.activeElement === el)).toBe(true);
          expect(await block.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
          await block.evaluate((el) => {
            el.scrollLeft = 100;
          });
          expect(await block.evaluate((el) => el.scrollLeft > 0)).toBe(true);
        }

        await assertExternalPopup(context, page, page.getByRole("link", { name: visit }), detailUrl);
        await page.getByRole("link", { name: back }).tap();
        await page.waitForURL(list);

        const externalCard = page.locator(".works-card").filter({ hasText: "个人网站" });
        await assertExternalPopup(
          context,
          page,
          externalCard.getByRole("link", { name: external }),
          "https://example.com/",
        );

        for (const missing of ["mobile-qa-missing-project", "side-project", "personal-website"]) {
          expect((await page.request.get(`${list}/${missing}`)).status(), missing).toBe(404);
        }
      }
    });
  });
}
