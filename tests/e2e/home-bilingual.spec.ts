import { randomUUID } from "node:crypto";
import { expect, OWNER_EMAIL, test } from "./fixtures/public-site.ts";
import { extractHiddenFormFields, submitFormAction } from "./helpers/admin-actions.ts";
import { openPublicMenu } from "./helpers/bilingual.ts";

test.describe("双语首页、语言路由、站点设置与页脚返回顶部", () => {
  test.describe.configure({ mode: "default" });

  test("根路径固定 301 到简体中文首页", { tag: ["@smoke"] }, async ({ publicSite }) => {
    const response = await publicSite.fetchPath("/", {
      redirect: "manual",
      headers: { "accept-language": "en-US,en;q=0.9" },
    });

    expect(response.status).toBe(301);
    const location = response.headers.get("location");
    expect(location).toBeTruthy();
    expect(new URL(location!, publicSite.origin).pathname).toBe("/zh");
  });

  test("不支持的界面语言返回 HTTP 404", async ({ publicSite }) => {
    const response = await publicSite.fetchPath("/fr", { redirect: "manual" });
    expect(response.status).toBe(404);
  });

  test("首页未配置介绍、联系入口和社交链接时省略相应内容", async ({ publicSite }) => {
    for (const locale of ["zh", "en"] as const) {
      const { response, html } = await publicSite.fetchHtml(`/${locale}`);
      const scriptBoundary = html.indexOf('<script id="_R_">');
      const renderedHtml = scriptBoundary >= 0 ? html.slice(0, scriptBoundary) : html;

      expect(response.status).toBe(200);
      expect(renderedHtml).not.toMatch(/联系我|Contact me/);
      expect(renderedHtml).not.toMatch(/href="mailto:/);
      expect(renderedHtml).not.toMatch(/public-footer__links/);
    }
  });

  test("双语首页按界面语言显示固定文案", { tag: ["@smoke"] }, async ({ publicSite }) => {
    const expectedByLocale = [
      [
        "zh",
        [
          "软件也有手感。",
          "代码写到最后，<br/>是给人用的。",
          "<span>从一个想法，</span><span",
          '<h2 id="process-title">让想法，',
          "上线后，再根据实际反馈往下做。",
          "想打磨一个界面、做一个应用，或者让 AI 接手一项重复工作，都可以来聊。",
          "<h3>UI 与交互设计</h3>",
        ],
      ],
      [
        "en",
        [
          "Software\nhas a feel.",
          "We write code<br/>for people.",
          "<span>From an idea,</span><span",
          '<h2 id="process-title">Ideas, ',
          "After launch, we use real feedback to decide what comes next.",
          "Want to refine an interface, build an app, or hand a repetitive task over to AI? Let’s talk.",
          "<h3>UI and interaction design</h3>",
        ],
      ],
    ] as const;

    for (const [locale, copy] of expectedByLocale) {
      const { response, html } = await publicSite.fetchHtml(`/${locale}`);
      expect(response.status).toBe(200);
      expect(html).toMatch(new RegExp(`<html[^>]*lang="${locale}"`));
      for (const expected of copy) {
        expect(html, `${locale} 应包含文案：${expected}`).toContain(expected);
      }
    }
  });

  test("首页中文短句和英文主标题在不同屏宽都显示两行", async ({ newContext }) => {
    const context = await newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();

    try {
      for (const [locale, selector] of [
        ["zh", ".hero__left"],
        ["en", ".hero__heading"],
      ] as const) {
        await page.goto(`/${locale}`);
        await page.evaluate(() => document.fonts.ready);
        for (const width of [320, 768, 1280, 1920]) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForFunction((expectedWidth) => document.documentElement.clientWidth === expectedWidth, width);
          await page.evaluate(
            () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
          );
          await expect(async () => {
            const { lines, right } = await page.locator(selector).evaluate((element) => {
              const bounds = element.getBoundingClientRect();
              return {
                lines: bounds.height / parseFloat(getComputedStyle(element).lineHeight),
                right: bounds.right,
              };
            });
            expect(Math.abs(lines - 2), `${locale} ${width}px 应为两行，实际 ${lines}`).toBeLessThan(0.05);
            expect(right, `${locale} ${width}px 文案不应超出视口`).toBeLessThanOrEqual(width);
          }).toPass({ timeout: 5_000 });
        }
      }
    } finally {
      await context.close();
    }
  });

  test("首页没有精选文章时隐藏滚动提示", async ({ newContext }) => {
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    try {
      for (const locale of ["zh", "en"] as const) {
        await page.goto(`/${locale}`);
        expect(await page.locator(".home-hero__explore").count()).toBe(0);
      }
    } finally {
      await context.close();
    }
  });

  test("未配置介绍时双语首页均不显示介绍段落", async ({ publicSite, newContext }) => {
    await publicSite.prisma.siteSetting.upsert({
      where: { id: 1 },
      create: { id: 1 },
      update: { heroIntroduction: null, heroIntroductionEn: null, contactUrl: null, socialLinks: [] },
    });
    await publicSite.restartServer({ authenticated: false });

    const context = await newContext();
    try {
      for (const locale of ["zh", "en"] as const) {
        const page = await context.newPage();
        try {
          await page.goto(`/${locale}`);
          expect(await page.locator(".hero__description p").count()).toBe(0);
        } finally {
          await page.close();
        }
      }
    } finally {
      await publicSite.prisma.siteSetting.deleteMany({ where: { id: 1 } });
      await publicSite.restartServer({ authenticated: false });
      await context.close();
    }
  });

  test("站点设置在中英文首页共用原文并按序展示", async ({ publicSite }) => {
    try {
      await publicSite.prisma.siteSetting.deleteMany({ where: { id: 1 } });
      await publicSite.prisma.siteSetting.create({
        data: {
          id: 1,
          heroIntroduction: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
          heroIntroductionEn: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
          contactUrl: "mailto:hello@example.com",
          socialLinks: [
            { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
            { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
          ],
        },
      });
      await publicSite.restartServer({ authenticated: false });

      for (const locale of ["zh", "en"] as const) {
        const { response, html } = await publicSite.fetchHtml(`/${locale}`);
        expect(response.status).toBe(200);
        expect(html).toMatch(/为真实任务构建清晰、可靠的产品。/);
        expect(html).toMatch(/保留第二行。/);
        expect(html).toMatch(/href="mailto:hello@example\.com"/);
        expect(html).toMatch(/GitHub/);
        expect(html).toMatch(/个人主页/);
        expect(html.indexOf("GitHub")).toBeLessThan(html.indexOf("个人主页"));
      }
    } finally {
      await publicSite.prisma.siteSetting.deleteMany({ where: { id: 1 } });
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test("首页切换其他页面后页脚回到顶部按钮仍可滚动到顶部", async ({ newContext }) => {
    test.setTimeout(90_000);
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const context = await newContext({ viewport });
      const page = await context.newPage();
      try {
        const scrollToBottom = async () => {
          await page.waitForFunction(
            () => {
              const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
              window.scrollTo(0, maxScroll);
              return maxScroll > 100 && Math.abs(window.scrollY - maxScroll) <= 2;
            },
            null,
            { timeout: 5_000 },
          );
        };

        const clickBackToTop = async (step: string) => {
          await scrollToBottom();
          await page.locator("a.public-footer__top:visible").click();
          await page.waitForFunction(() => window.scrollY === 0, null, { timeout: 5_000 }).catch(async () => {
            const scrollY = await page.evaluate(() => window.scrollY);
            expect(scrollY, `${step}（${viewport.width}x${viewport.height}）点击回到顶部后应回到页面顶部`).toBe(0);
          });
        };

        await page.goto("/zh");
        await page.locator("a.public-footer__top:visible").waitFor({ state: "visible" });
        await clickBackToTop("首页首次");

        let menu = await openPublicMenu(page);
        await menu.getByRole("link", { name: "文章", exact: true }).click();
        await page.waitForURL("**/zh/articles");
        await page.locator("a.public-footer__top:visible").waitFor({ state: "visible" });
        await clickBackToTop("切换至文章列表后首次");
        await clickBackToTop("切换至文章列表后再次");

        menu = await openPublicMenu(page);
        await menu.getByRole("link", { name: "作品", exact: true }).click();
        await page.waitForURL("**/zh/projects");
        await page.locator("a.public-footer__top:visible").waitFor({ state: "visible" });
        await clickBackToTop("切换至作品列表后");
      } finally {
        await context.close();
      }
    }
  });

  test("站长可以保存站点设置；无效或失败时保留输入并即时更新首页", async ({ publicSite, newContext }) => {
    test.setTimeout(120_000);
    const setting = {
      heroIntroduction: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
      heroIntroductionEn: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
      contactUrl: "mailto:hello@example.com",
      socialLinks: [
        { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
        { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
      ],
    };

    const owner = await publicSite.createSessionCookie({
      name: "隔离测试站长",
      idPrefix: "site-settings-owner",
    });
    const visitor = await publicSite.createSessionCookie({
      email: "visitor@example.test",
      name: "隔离测试访客",
      idPrefix: "site-settings-visitor",
    });

    const postSettings = (
      hiddenFields: Array<[string, string]>,
      values: {
        heroIntroduction: string;
        heroIntroductionEn?: string;
        contactUrl: string;
        socialLinks: Array<{ name: string; url: string; icon: string }>;
      },
      cookie?: string,
    ) =>
      submitFormAction(
        publicSite.origin,
        "/admin",
        hiddenFields,
        {
          heroIntroduction: values.heroIntroduction,
          heroIntroductionEn: values.heroIntroductionEn ?? values.heroIntroduction,
          contactUrl: values.contactUrl,
          socialLinks: JSON.stringify(values.socialLinks),
        },
        cookie,
      );

    let articleContext: Awaited<ReturnType<typeof newContext>> | undefined;
    let savedArticleId: string | undefined;

    try {
      await publicSite.prisma.siteSetting.upsert({
        where: { id: 1 },
        create: { id: 1, ...setting },
        update: setting,
      });
      await publicSite.restartServer({ authenticated: true });

      const sessionResponse = await publicSite.fetchPath("/api/auth/get-session", {
        headers: { cookie: owner.cookieHeader },
      });
      expect(sessionResponse.status).toBe(200);
      expect((await sessionResponse.json()).user.email).toBe(OWNER_EMAIL);

      const { response: adminResponse, html: adminHtml } = await publicSite.fetchHtml("/admin", {
        headers: { cookie: owner.cookieHeader },
      });
      expect(adminResponse.status).toBe(200);
      expect(adminHtml).toMatch(/首页设置/);
      const settingsForm = extractHiddenFormFields(adminHtml, (form) => form.includes('class="admin-settings-form"'));

      const { html: articlePageHtml } = await publicSite.fetchHtml("/admin/articles/new", {
        headers: { cookie: owner.cookieHeader },
      });
      const articleForm = extractHiddenFormFields(articlePageHtml, (form) => form.includes('class="article-editor"'));

      const projectId = "http-internal";
      const { html: projectsHtml } = await publicSite.fetchHtml(`/admin/projects/${projectId}`, {
        headers: { cookie: owner.cookieHeader },
      });
      const projectForm = extractHiddenFormFields(projectsHtml, (form) => form.includes('class="admin-project-form"'));

      const initialSetting = await publicSite.prisma.siteSetting.findUnique({ where: { id: 1 } });
      const initialArticleCount = await publicSite.prisma.article.count();
      const initialProject = await publicSite.prisma.project.findUnique({ where: { id: projectId } });

      for (const [label, unauthorizedCookie] of [
        ["匿名访客", undefined],
        ["非站长", visitor.cookieHeader],
      ] as const) {
        const settingsResult = await postSettings(
          settingsForm,
          {
            heroIntroduction: `未经授权的首页修改 ${label}`,
            contactUrl: "https://example.com/unauthorized",
            socialLinks: [],
          },
          unauthorizedCookie,
        );
        expect(
          [303, 307, 404].includes(settingsResult.status),
          `${label} 修改首页设置应被拒绝，收到 ${settingsResult.status}`,
        ).toBe(true);
        await settingsResult.arrayBuffer();
        expect(await publicSite.prisma.siteSetting.findUnique({ where: { id: 1 } })).toEqual(initialSetting);

        const articleResult = await submitFormAction(
          publicSite.origin,
          "/admin/articles/new",
          articleForm,
          {
            intent: "save",
            title: `未经授权的文章 ${label}`,
            excerpt: "这条提交内容完整且可保存。",
            bodyLanguage: "zh",
            body: "有效正文。",
            slug: `unauthorized-${label === "匿名访客" ? "anonymous" : "visitor"}`,
          },
          unauthorizedCookie,
        );
        expect(
          [303, 307, 404].includes(articleResult.status),
          `${label} 新建文章应被拒绝，收到 ${articleResult.status}`,
        ).toBe(true);
        await articleResult.arrayBuffer();
        expect(await publicSite.prisma.article.count()).toBe(initialArticleCount);

        const projectResult = await submitFormAction(
          publicSite.origin,
          `/admin/projects/${projectId}`,
          projectForm,
          {
            id: projectId,
            slug: "http-internal",
            name: `未经授权的作品修改 ${label}`,
            description: "有效的作品简介。",
            type: "实验项目",
            cardTarget: "INTERNAL",
            url: "",
            coverImage: "",
            body: "## 正文\n\n有效作品正文。",
            contentLanguage: "zh",
          },
          unauthorizedCookie,
        );
        expect(
          [303, 307, 404].includes(projectResult.status),
          `${label} 修改作品应被拒绝，收到 ${projectResult.status}`,
        ).toBe(true);
        await projectResult.arrayBuffer();
        expect(await publicSite.prisma.project.findUnique({ where: { id: projectId } })).toEqual(initialProject);
      }

      articleContext = await newContext();
      await publicSite.addSessionCookie(articleContext, owner.token);
      const articlePage = await articleContext.newPage();

      await articlePage.goto("/admin/articles/new");
      await articlePage.locator("#article-slug").fill("freshly-entered-slug");
      await articlePage.getByRole("button", { name: "发布文章" }).click();
      const dialog = articlePage.getByRole("alertdialog");
      await dialog.getByText("确认首次发布到 /articles/freshly-entered-slug 吗？").waitFor();
      await dialog.getByRole("button", { name: "取消" }).click();

      const savedArticle = await publicSite.prisma.article.create({
        data: {
          title: "保存前的测试文章",
          excerpt: "已发布文章的测试摘要。",
          body: "## 正文\n\n用于验证保存反馈。",
          bodyLanguage: "zh",
          slug: `article-save-${randomUUID()}`,
          status: "PUBLISHED",
          firstPublishedAt: new Date(),
        },
      });
      savedArticleId = savedArticle.id;

      await articlePage.goto(`/admin/articles/${savedArticle.id}`);
      await articlePage.locator("#article-title").fill("保存后的测试文章");
      const save = articlePage.locator('button[name="intent"][value="save"]');
      await save.click();
      await articlePage.getByRole("alertdialog").getByRole("button", { name: "保存并立即公开" }).click();
      await articlePage.getByRole("status").filter({ hasText: "文章已保存。" }).waitFor();
      expect(await save.isEnabled()).toBe(true);
      await articlePage.reload();
      expect(await articlePage.locator("#article-title").inputValue()).toBe("保存后的测试文章");
      expect((await publicSite.prisma.article.findUnique({ where: { id: savedArticle.id } }))?.status).toBe("PUBLISHED");

      await articlePage.goto("/admin");
      const contactInput = articlePage.locator("#contact-url");
      await contactInput.fill("http://example.com/contact");
      await articlePage.getByRole("button", { name: "保存设置" }).click();
      await articlePage.getByText("请修正以下字段：主要联系入口。", { exact: true }).waitFor();
      await articlePage.waitForFunction(() => document.activeElement?.id === "contact-url");
      expect(await contactInput.getAttribute("aria-invalid")).toBe("true");
      await contactInput.fill("hello@example.com");

      const heroIntroductionEn = await articlePage.locator("#hero-introduction-en").inputValue();
      await articlePage.locator("#hero-introduction-en").fill("   ");
      await articlePage.getByRole("button", { name: "保存设置" }).click();
      await articlePage.getByText("请修正以下字段：Hero 英文介绍。", { exact: true }).waitFor();
      expect(await articlePage.locator("#hero-introduction-en").getAttribute("aria-invalid")).toBe("true");
      await articlePage.locator("#hero-introduction-en").fill(heroIntroductionEn);

      const firstIcon = articlePage.getByRole("combobox", { name: "第 1 条社交链接图标" });
      await firstIcon.click({ timeout: 5_000 });
      await articlePage.getByRole("option", { name: "GitHub", exact: true }).click({ timeout: 5_000 });
      expect(await articlePage.getByLabel("第 1 条社交链接图标预览").count()).toBe(1);

      await articlePage.getByRole("button", { name: "添加社交链接" }).click();
      await articlePage.getByRole("textbox", { name: "第 3 条社交链接名称" }).fill("X");
      await articlePage.getByRole("textbox", { name: "第 3 条社交链接 HTTPS 地址" }).fill("https://x.com/example");
      await articlePage.getByRole("combobox", { name: "第 3 条社交链接图标" }).click();
      await articlePage.getByRole("option", { name: "X", exact: true }).click();

      await articlePage.getByRole("button", { name: "添加社交链接" }).click();
      await articlePage.getByRole("textbox", { name: "第 4 条社交链接名称" }).fill("Google");
      await articlePage.getByRole("textbox", { name: "第 4 条社交链接 HTTPS 地址" }).fill("https://google.com");
      await articlePage.getByRole("combobox", { name: "第 4 条社交链接图标" }).click();
      await articlePage.getByRole("option", { name: "Google", exact: true }).click();

      await articlePage.getByRole("button", { name: "将第 4 条社交链接上移" }).click();
      await articlePage.locator("#hero-introduction").fill("联合保存的中文介绍");
      await articlePage.locator("#hero-introduction-en").fill("Introduction saved with brand icons");
      await articlePage.getByRole("button", { name: "保存设置" }).click();
      await articlePage.getByRole("status").filter({ hasText: "已保存" }).waitFor();

      await articlePage.reload();
      const savedSocialLinks = JSON.parse(await articlePage.locator('input[name="socialLinks"]').inputValue());
      expect(savedSocialLinks).toEqual([
        { name: "GitHub", url: "https://github.com/lawson", icon: "github" },
        { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
        { name: "Google", url: "https://google.com", icon: "google" },
        { name: "X", url: "https://x.com/example", icon: "x" },
      ]);

      for (const locale of ["zh", "en"] as const) {
        await articlePage.goto(`/${locale}`);
        await articlePage
          .getByText(locale === "zh" ? "联合保存的中文介绍" : "Introduction saved with brand icons", { exact: true })
          .first()
          .waitFor();
        await articlePage.waitForFunction(() => document.querySelectorAll(".public-footer__links a").length === 4);
        const links = articlePage.locator(".public-footer__links a");
        expect(await links.allTextContents()).toEqual(["GitHub", "个人主页", "Google", "X"]);
        const paths: Array<string | null> = [];
        for (const name of ["GitHub", "Google", "X"]) {
          const link = articlePage.locator(".public-footer__links").getByRole("link", { name, exact: true });
          expect(await link.locator("svg").count()).toBe(2);
          paths.push(await link.locator("svg").first().locator("path").getAttribute("d"));
        }
        expect(new Set(paths).size).toBe(3);
      }

      await articleContext.close();
      articleContext = undefined;

      for (const [zh, en] of [
        ["", "English introduction"],
        ["中文介绍", "   "],
      ] as const) {
        const response = await postSettings(
          settingsForm,
          {
            heroIntroduction: zh,
            heroIntroductionEn: en,
            contactUrl: "hello@example.com",
            socialLinks: [],
          },
          owner.cookieHeader,
        );
        const body = await response.text();
        expect(response.status).toBe(200);
        expect(body).toMatch(/请修正以下字段/);
        expect(body).not.toMatch(/已保存，首页内容已更新/);
      }

      const invalidResponse = await postSettings(
        settingsForm,
        {
          heroIntroduction: "无效保存时仍保留这段输入",
          contactUrl: "http://example.com/contact",
          socialLinks: [{ name: "GitHub", url: "https://github.com/lawson", icon: "code" }],
        },
        owner.cookieHeader,
      );
      const invalidBody = await invalidResponse.text();
      expect(invalidResponse.status, invalidBody.slice(0, 1_500)).toBe(200);
      expect(invalidBody).toMatch(/请输入有效的邮箱地址、mailto: 链接或 HTTPS 地址/);
      expect(invalidBody).toMatch(/无效保存时仍保留这段输入/);
      expect(
        (await publicSite.prisma.siteSetting.findUnique({ where: { id: 1 } }))?.heroIntroduction?.replace(/\r\n/g, "\n"),
      ).toBe("联合保存的中文介绍");

      await publicSite.prisma.$executeRawUnsafe(`
        CREATE FUNCTION reject_site_setting_write() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'isolated test save failure';
        END;
        $$
      `);
      await publicSite.prisma.$executeRawUnsafe(`
        CREATE TRIGGER reject_site_setting_write
        BEFORE INSERT OR UPDATE ON "SiteSetting"
        FOR EACH ROW EXECUTE FUNCTION reject_site_setting_write()
      `);

      const failedSaveResponse = await postSettings(
        settingsForm,
        {
          heroIntroduction: "数据库失败时仍保留这段输入",
          contactUrl: "https://example.com/contact",
          socialLinks: [],
        },
        owner.cookieHeader,
      );
      const failedSaveBody = await failedSaveResponse.text();
      expect(failedSaveResponse.status).toBe(200);
      expect(failedSaveBody).toMatch(/保存失败，请稍后重试/);
      expect(failedSaveBody).toMatch(/数据库失败时仍保留这段输入/);
      expect(
        (await publicSite.prisma.siteSetting.findUnique({ where: { id: 1 } }))?.heroIntroduction?.replace(/\r\n/g, "\n"),
      ).toBe("联合保存的中文介绍");

      await publicSite.prisma.$executeRawUnsafe(`DROP TRIGGER reject_site_setting_write ON "SiteSetting"`);
      await publicSite.prisma.$executeRawUnsafe("DROP FUNCTION reject_site_setting_write()");

      const savedResponse = await postSettings(
        settingsForm,
        {
          heroIntroduction: "保存后立即公开的介绍",
          heroIntroductionEn: "An independently saved introduction",
          contactUrl: "hello@example.com",
          socialLinks: [
            { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
            { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
          ],
        },
        owner.cookieHeader,
      );
      const savedBody = await savedResponse.text();
      expect(savedResponse.status).toBe(200);
      expect(savedBody).toMatch(/已保存，首页内容已更新/);

      const updated = await publicSite.prisma.siteSetting.findUnique({ where: { id: 1 } });
      expect(updated?.heroIntroduction).toBe("保存后立即公开的介绍");
      expect(updated?.contactUrl).toBe("mailto:hello@example.com");
      expect(updated?.socialLinks).toEqual([
        { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
        { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
      ]);

      const { response: publicResponse, html: publicHtml } = await publicSite.fetchHtml("/zh");
      expect(publicResponse.status).toBe(200);
      expect(publicHtml).toMatch(/保存后立即公开的介绍/);
      expect(publicHtml).not.toMatch(/An independently saved introduction/);

      const { html: englishHtml } = await publicSite.fetchHtml("/en");
      expect(englishHtml).toMatch(/An independently saved introduction/);
      expect(englishHtml).not.toMatch(/保存后立即公开的介绍/);
      expect(publicHtml).toMatch(/href="mailto:hello@example\.com"/);
    } finally {
      await articleContext?.close();
      await publicSite.prisma
        .$executeRawUnsafe(`DROP TRIGGER IF EXISTS reject_site_setting_write ON "SiteSetting"`)
        .catch(() => {});
      await publicSite.prisma
        .$executeRawUnsafe("DROP FUNCTION IF EXISTS reject_site_setting_write()")
        .catch(() => {});
      if (savedArticleId) {
        await publicSite.prisma.article.deleteMany({ where: { id: savedArticleId } });
      }
      await publicSite.prisma.siteSetting.deleteMany({ where: { id: 1 } });
      await owner.cleanup();
      await visitor.cleanup();
      await publicSite.restartServer({ authenticated: false });
    }
  });
});
