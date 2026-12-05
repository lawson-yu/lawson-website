import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, devices, webkit } from "playwright";

const slug = "mobile-qa-long-project";
const title = "PortableReadingWorkbenchForLongUninterruptedProjectTitlesAcrossMobileBrowsers".repeat(2);
const cover = "/images/services/frontend.webp";
const detailUrl = "https://projects-qa.example/visit";
const origin = process.env.PROJECTS_MOBILE_ORIGIN ?? "http://127.0.0.1:3413";

async function seedProject() {
  const connectionString = process.env.PROJECTS_MOBILE_TEST_DATABASE_URL;
  assert.ok(connectionString, "请指定已迁移的隔离测试库 PROJECTS_MOBILE_TEST_DATABASE_URL");
  const { seedDemoDatabase } = await import("../prisma/seed.ts");
  await seedDemoDatabase(connectionString);
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../src/generated/prisma/client.ts");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const columns = Array.from({ length: 14 }, (_, index) => `Section ${index + 1}`);
  const row = (cells) => `| ${cells.join(" | ")} |`;
  const data = {
    slug,
    name: title,
    description: "面向窄视口的站内作品。 LongDescriptionToken".repeat(4),
    type: "界面实验",
    contentLanguage: "zh",
    cardTarget: "INTERNAL",
    status: "PUBLISHED",
    firstPublishedAt: new Date("2030-01-01T00:00:00Z"),
    url: detailUrl,
    coverImage: cover,
    body: [
      "## 项目背景",
      "一段可读的正文和一张项目图片。",
      "![项目正文图](/images/services/design.webp)",
      "## 项目数据",
      [row(columns), row(columns.map(() => "---")), row(columns.map(() => "Example value"))].join("\n"),
      `\`\`\`text\n${"scrolling_code_token_".repeat(12)}\n\`\`\``,
    ].join("\n\n"),
  };
  try {
    await prisma.project.upsert({ where: { slug }, create: data, update: data });
  } finally {
    await prisma.$disconnect();
  }
}

async function assertPageWidth(page, width) {
  const sizes = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
  assert.deepEqual(sizes, [width, width], "页面须保持视口宽度");
}

async function assertExternalPopup(context, page, link, target) {
  await context.route(target, (route) => route.fulfill({
    contentType: "text/plain; charset=utf-8",
    body: "作品访问入口",
  }));
  const original = page.url();
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.match(await link.getAttribute("rel"), /\bnoopener\b/);
  const [popup] = await Promise.all([page.waitForEvent("popup"), link.tap()]);
  await popup.waitForURL(target);
  assert.equal(await popup.locator("body").innerText(), "作品访问入口");
  assert.equal(page.url(), original);
  await popup.close();
}

if (process.argv.includes("--seed")) {
  await seedProject();
} else {
  for (const [engine, device, width, height] of [
    [chromium, "Pixel 7", 390, 844],
    [webkit, "iPhone SE", 320, 568],
  ]) {
    test(`${device} ${width}×${height} 的双语作品列表、详情和外链`, { timeout: 90_000 }, async (t) => {
      const browser = await engine.launch();
      t.after(() => browser.close());
      t.diagnostic(`${engine.name()} ${browser.version()}，Playwright 设备仿真`);
      const context = await browser.newContext({ ...devices[device], viewport: { width, height }, reducedMotion: "reduce" });
      const page = await context.newPage();

      for (const [locale, browse, internal, external, visit, back] of [
        ["zh", "浏览所有作品", "查看项目详情", "外部网站（新标签页）", "访问项目", "返回作品列表"],
        ["en", "Browse all works", "View project details", "External site (opens in a new tab)", "Visit project", "Back to works"],
      ]) {
        const list = `${origin}/${locale}/projects`;
        const detail = `${list}/${slug}`;
        assert.equal((await page.goto(list)).status(), 200);
        const card = page.locator(".works-card").filter({ hasText: title });
        const cardTitle = card.locator(".works-card__title");
        await cardTitle.waitFor();
        await page.evaluate(() => document.fonts.ready);
        await assertPageWidth(page, width);
        assert.equal(await cardTitle.innerText(), title);
        const cardGeometry = await card.evaluate((element) => {
          const title = element.querySelector(".works-card__title");
          const cover = element.querySelector(".works-card__cover");
          const overlay = element.querySelector(".works-card__cover-title");
          return {
            wraps: title.offsetHeight > parseFloat(getComputedStyle(title).lineHeight),
            overlayFits: overlay.offsetHeight < cover.clientHeight && cover.scrollHeight === cover.clientHeight,
            coverImage: getComputedStyle(cover).backgroundImage,
          };
        });
        assert.ok(cardGeometry.wraps, "卡片完整标题应自然换行");
        assert.ok(cardGeometry.overlayFits, "封面应容纳重复标题的可见部分");
        assert.ok(cardGeometry.coverImage.includes(cover));
        assert.equal((await page.request.get(`${origin}${cover}`)).status(), 200);
        const dates = await page.locator(".works-card time").evaluateAll((times) => times.map((time) => time.dateTime));
        assert.deepEqual(dates, [...dates].sort().reverse());

        await page.getByRole("link", { name: browse }).tap();
        await page.waitForURL(`${list}#works-grid`);
        await page.waitForFunction(() => window.scrollY > 100);
        await card.getByRole("link", { name: new RegExp(internal) }).tap();
        await page.waitForURL(detail);
        await page.getByRole("heading", { level: 1, name: title }).waitFor();
        await assertPageWidth(page, width);
        assert.equal(await page.locator("html").getAttribute("lang"), locale);
        assert.equal(await page.locator(".content-reading article").getAttribute("lang"), "zh");
        for (const image of [page.locator(".content-reading__cover img"), page.getByRole("img", { name: "项目正文图" })]) {
          await image.scrollIntoViewIfNeeded();
          const handle = await image.elementHandle();
          await page.waitForFunction((element) => element.complete && element.naturalWidth > 0 && element.getBoundingClientRect().right <= innerWidth, handle);
        }
        for (const selector of [".project-markdown__table", ".project-markdown pre"]) {
          const block = page.locator(selector);
          await block.focus();
          assert.equal(await block.evaluate((el) => document.activeElement === el), true);
          assert.ok(await block.evaluate((el) => el.scrollWidth > el.clientWidth));
          await block.evaluate((el) => { el.scrollLeft = 100; });
          assert.ok(await block.evaluate((el) => el.scrollLeft > 0));
        }
        await assertExternalPopup(context, page, page.getByRole("link", { name: visit }), detailUrl);
        await page.getByRole("link", { name: back }).tap();
        await page.waitForURL(list);
        const externalCard = page.locator(".works-card").filter({ hasText: "个人网站" });
        await assertExternalPopup(context, page, externalCard.getByRole("link", { name: external }), "https://example.com/");
        for (const missing of ["mobile-qa-missing-project", "side-project", "personal-website"]) {
          assert.equal((await page.request.get(`${list}/${missing}`)).status(), 404, missing);
        }
      }
    });
  }
}
