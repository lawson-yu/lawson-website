import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures/public-site.ts";
import { extractHiddenFormFields, submitFormAction } from "./helpers/admin-actions.ts";
import { navigateToHome } from "./helpers/bilingual.ts";

test.describe("首页精选文章与首页作品管理", () => {
  test.describe.configure({ mode: "default" });

  test("站长分别管理首页精选顺序与上限，撤下内容可恢复位置并复用作品卡片入口", async ({
    publicSite,
    newContext,
  }) => {
    test.setTimeout(120_000);
    const suffix = randomUUID().slice(0, 8);
    const articleIds = Array.from({ length: 6 }, (_, index) => `featured-${suffix}-article-${index + 1}`);
    const projectIds = Array.from({ length: 4 }, (_, index) => `featured-${suffix}-project-${index + 1}`);
    const articleRanks = await publicSite.prisma.article.findMany({
      where: { featuredRank: { not: null } },
      select: { id: true, featuredRank: true },
    });
    const projectRanks = await publicSite.prisma.project.findMany({
      where: { featuredRank: { not: null } },
      select: { id: true, featuredRank: true },
    });
    const owner = await publicSite.createSessionCookie({
      name: "首页精选验收站长",
      idPrefix: `featured-owner-${suffix}`,
    });

    let context: Awaited<ReturnType<typeof newContext>> | undefined;

    try {
      await publicSite.prisma.article.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
      await publicSite.prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });

      await publicSite.prisma.article.createMany({
        data: articleIds.map((id, index) => ({
          id,
          slug: id,
          title: `首页精选文章 ${index + 1}`,
          excerpt: "用于验证首页精选文章顺序。",
          bodyLanguage: "zh",
          body: "## 正文\n\n隔离数据库中的精选文章。",
          status: "PUBLISHED",
          firstPublishedAt: new Date(`2026-11-${String(10 + index).padStart(2, "0")}T00:00:00Z`),
        })),
      });

      await publicSite.prisma.project.createMany({
        data: projectIds.map((id, index) => {
          const external = index === 1 || index === 3;
          return {
            id,
            slug: id,
            name: `首页精选作品 ${index + 1}`,
            description: "用于验证首页作品顺序和卡片入口。",
            type: "验收作品",
            cardTarget: external ? "EXTERNAL" : "INTERNAL",
            status: "PUBLISHED",
            url: external ? `https://${id}.example/open` : null,
            body: external ? null : "## 正文\n\n隔离数据库中的站内作品。",
            contentLanguage: external ? null : "zh",
            firstPublishedAt: new Date(`2026-11-${String(10 + index).padStart(2, "0")}T00:00:00Z`),
          };
        }),
      });

      await publicSite.restartServer({ authenticated: false });
      const { response: emptyHomeResponse, html: emptyHomeHtml } = await publicSite.fetchHtml("/zh");
      expect(emptyHomeResponse.status).toBe(200);
      expect(emptyHomeHtml).not.toMatch(/id="featured-articles"|id="featured-projects"/);
      expect(emptyHomeHtml).not.toMatch(/class="[^"]*\bhome-hero__explore\b[^"]*"/);

      await publicSite.restartServer({ authenticated: true });

      async function getAction(path: string, predicate: (markup: string) => boolean) {
        const { response: pageResponse, html } = await publicSite.fetchHtml(path, {
          headers: { cookie: owner.cookieHeader },
        });
        expect(pageResponse.status, `无法读取管理页 ${path}`).toBe(200);
        return extractHiddenFormFields(html, predicate);
      }

      async function addFeatured(path: string, id: string) {
        const form = await getAction(
          path,
          (markup) => markup.includes('value="add"') && markup.includes(`name="id" value="${id}"`),
        );
        const result = await submitFormAction(publicSite.origin, path, form, { id, intent: "add" }, owner.cookieHeader);
        expect(result.status, `加入首页精选失败：${id}，状态 ${result.status}`).toBeLessThan(400);
        await result.arrayBuffer();
      }

      await addFeatured("/admin/articles", articleIds[0]);
      await addFeatured("/admin/articles", articleIds[1]);

      const adminContext = await newContext();
      try {
        await publicSite.addSessionCookie(adminContext, owner.token);
        const admin = await adminContext.newPage();
        const hydrationErrors: string[] = [];
        admin.on("console", (message) => {
          if (message.type() === "error" && /hydrat/i.test(message.text())) {
            hydrationErrors.push(message.text());
          }
        });

        for (const [path, id, title] of [
          ["articles", articleIds[1], "首页精选文章 2"],
          ["projects", projectIds[1], "首页精选作品 2"],
        ] as const) {
          if (path === "projects") {
            for (const projectId of projectIds.slice(0, 3)) {
              await addFeatured("/admin/projects", projectId);
            }
          }
          const filter = admin.getByLabel("首页精选", { exact: true });
          let releaseScripts!: () => void;
          const scriptsReady = new Promise<void>((resolve) => {
            releaseScripts = resolve;
          });
          await admin.route("**/_next/**/*.js*", async (route) => {
            await scriptsReady;
            await route.continue();
          });
          try {
            await admin.goto(`/admin/${path}`, { waitUntil: "commit" });
            await filter.waitFor();
            // 水合会重置筛选状态，脚本到达前必须禁用，否则快速点击会丢失。
            expect(await filter.isDisabled()).toBe(true);
          } finally {
            releaseScripts();
            await admin.unrouteAll({ behavior: "wait" });
          }

          await filter.click();
          await admin.getByRole("option", { name: "已设为首页精选", exact: true }).click();
          const row = admin.getByRole("row").filter({ hasText: title });
          await row.getByRole("button", { name: `上移：${title}` }).click();
          await row.getByText("首页精选 · 第 1 位", { exact: true }).waitFor();
          expect(await admin.locator("#admin-main table").count()).toBe(1);
          await row.getByRole("button", { name: "操作" }).click();
          await admin.getByRole("menuitem", { name: "编辑" }).click();
          await admin.waitForURL(`**/admin/${path}/${id}`);
          await admin.locator(".admin-head").getByText("首页精选 · 第 1 位", { exact: true }).waitFor();
        }
        expect(hydrationErrors).toEqual([]);
      } finally {
        await adminContext.close();
      }

      for (const id of articleIds.slice(2, 5)) {
        await addFeatured("/admin/articles", id);
      }

      let { html: adminHtml } = await publicSite.fetchHtml("/admin/articles", {
        headers: { cookie: owner.cookieHeader },
      });
      expect(adminHtml).toMatch(/5\s*\/\s*5/);
      let form = extractHiddenFormFields(adminHtml, (markup) => markup.includes('value="add"'));
      let response = await submitFormAction(
        publicSite.origin,
        "/admin/articles",
        form,
        { id: articleIds[5], intent: "add" },
        owner.cookieHeader,
      );
      expect(response.status, `超限精选操作应安全忽略：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();
      expect(
        (await publicSite.prisma.article.findUnique({ where: { id: articleIds[5] }, select: { featuredRank: true } }))
          ?.featuredRank,
      ).toBeNull();

      form = await getAction(
        "/admin/articles",
        (markup) =>
          markup.includes(`name="id" value="${articleIds[4]}"`) &&
          markup.includes('value="remove"') &&
          markup.includes('name="intent"'),
      );
      response = await submitFormAction(
        publicSite.origin,
        "/admin/articles",
        form,
        { id: articleIds[4], intent: "remove" },
        owner.cookieHeader,
      );
      expect(response.status, `移出首页精选失败：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();
      expect(
        (await publicSite.prisma.article.findUnique({ where: { id: articleIds[4] }, select: { featuredRank: true } }))
          ?.featuredRank,
      ).toBeNull();

      await addFeatured("/admin/articles", articleIds[5]);
      expect(
        (await publicSite.prisma.article.findUnique({ where: { id: articleIds[5] }, select: { featuredRank: true } }))
          ?.featuredRank,
      ).not.toBeNull();

      adminHtml = (await publicSite.fetchHtml("/admin/projects", { headers: { cookie: owner.cookieHeader } })).html;
      expect(adminHtml).toMatch(/3\s*\/\s*3/);
      form = extractHiddenFormFields(adminHtml, (markup) => markup.includes('value="add"'));
      response = await submitFormAction(
        publicSite.origin,
        "/admin/projects",
        form,
        { id: projectIds[3], intent: "add" },
        owner.cookieHeader,
      );
      expect(response.status, `超限作品精选操作应安全忽略：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();

      context = await newContext({ viewport: { width: 1280, height: 900 } });
      let page = await context.newPage();
      await navigateToHome(
        page,
        "/zh",
        () => {
          const visibleCount = (selector: string) =>
            [...document.querySelectorAll(selector)].filter((element) => element.checkVisibility()).length;
          return (
            visibleCount("#featured-articles .home-featured__article") === 5 &&
            visibleCount("#featured-projects .works-card") === 3
          );
        },
        { waitForCharacter: false },
      );

      expect(await page.getByText("滚动浏览 · 选择作品可预览", { exact: true }).count()).toBe(0);
      expect(await page.getByText("相对阶段示意，具体节奏随项目而定。", { exact: true }).count()).toBe(0);

      const prompt = page.locator(".home-hero__explore:visible");
      expect(await prompt.count()).toBe(1);
      expect((await prompt.locator(".home-hero__explore-label").textContent())?.trim()).toBe("Explore Below");
      expect(await prompt.locator("svg[aria-hidden=true]").count()).toBe(1);
      expect((await prompt.locator(".home-hero__explore-description").innerText()).trim()).toBe("向下浏览精选文章");
      expect(await prompt.evaluate((element) => element.tagName)).toBe("P");
      expect(await prompt.getAttribute("aria-hidden")).toBe("true");
      expect(await prompt.getAttribute("tabindex")).toBeNull();
      expect(await prompt.locator("a, button, [tabindex]").count()).toBe(0);

      let articleCards = page.locator("#featured-articles .home-featured__article:visible");
      expect(await articleCards.count()).toBe(5);
      expect(await articleCards.locator(".article-card__title").allTextContents()).toEqual([
        "首页精选文章 2",
        "首页精选文章 1",
        "首页精选文章 3",
        "首页精选文章 4",
        "首页精选文章 6",
      ]);
      expect(await articleCards.locator(".article-card__title").first().getAttribute("href")).toBe(
        `/zh/articles/${articleIds[1]}`,
      );
      expect(
        await page
          .locator(".home-featured-articles:visible, .home-particle-transition:visible, .home-featured-projects:visible")
          .evaluateAll((sections) => sections.map((section) => section.getAttribute("data-home-motion"))),
      ).toEqual(["featured-articles", "particle-transition", "home-projects"]);

      await page.close();
      page = await context.newPage();
      await navigateToHome(
        page,
        "/en",
        () => {
          const visible = (selector: string) =>
            [...document.querySelectorAll(selector)].filter((element) => element.checkVisibility());
          return (
            visible("#featured-articles .article-card__title").length === 5 &&
            visible("#featured-projects-title").some((element) => element.textContent === "Selected works")
          );
        },
        { waitForCharacter: false },
      );
      await page.getByRole("heading", { name: "Featured articles" }).waitFor();
      expect(await page.getByText("Scroll to explore · Select a work to preview", { exact: true }).count()).toBe(0);
      expect(
        await page.getByText("Relative stages only; the pace depends on each project.", { exact: true }).count(),
      ).toBe(0);
      expect(await page.locator(".home-hero__explore-description:visible").innerText()).toBe(
        "Scroll to explore featured articles",
      );
      expect(await page.locator("#featured-articles .article-card__title:visible").count()).toBe(5);
      expect(await page.locator("#featured-projects-title:visible").innerText()).toBe("Selected works");

      await page.close();
      page = await context.newPage();
      await navigateToHome(
        page,
        "/zh",
        () =>
          [...document.querySelectorAll("#featured-projects .works-card")].filter((element) => element.checkVisibility())
            .length === 3,
        { waitForCharacter: false },
      );

      let homeProjects = page.locator("#featured-projects .works-card:visible");
      expect(await homeProjects.count()).toBe(3);
      expect(await homeProjects.locator(".works-card__title").allTextContents()).toEqual([
        "首页精选作品 2",
        "首页精选作品 1",
        "首页精选作品 3",
      ]);
      const internalHomeCard = homeProjects.filter({ hasText: "首页精选作品 1" });
      const externalHomeCard = homeProjects.filter({ hasText: "首页精选作品 2" });
      expect(await internalHomeCard.locator(".works-card__link").getAttribute("href")).toBe(
        `/zh/projects/${projectIds[0]}`,
      );
      expect(await externalHomeCard.locator(".works-card__link").getAttribute("href")).toBe(
        `https://${projectIds[1]}.example/open`,
      );

      await page.close();
      page = await context.newPage();
      await page.goto("/zh/projects");
      const projectList = page.locator(".works-grid .works-card:visible");
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll(".works-grid .works-card")].some(
            (card) => card.checkVisibility() && card.textContent?.includes("首页精选作品 4"),
          ),
        null,
        { timeout: 15_000 },
      );
      expect(await projectList.filter({ hasText: "首页精选作品 4" }).count(), "未精选作品仍保留在作品列表").toBe(1);
      expect(
        await projectList.filter({ hasText: "首页精选作品 1" }).locator(".works-card__link").getAttribute("href"),
      ).toBe(`/zh/projects/${projectIds[0]}`);
      expect(
        await projectList.filter({ hasText: "首页精选作品 2" }).locator(".works-card__link").getAttribute("href"),
      ).toBe(`https://${projectIds[1]}.example/open`);

      let articleEditor = (
        await publicSite.fetchHtml(`/admin/articles/${articleIds[1]}`, { headers: { cookie: owner.cookieHeader } })
      ).html;
      form = extractHiddenFormFields(articleEditor, (markup) => markup.includes('class="article-editor"'));
      response = await submitFormAction(
        publicSite.origin,
        `/admin/articles/${articleIds[1]}`,
        form,
        { intent: "withdraw" },
        owner.cookieHeader,
      );
      expect(response.status, `撤下精选文章失败：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();

      await page.close();
      page = await context.newPage();
      await navigateToHome(
        page,
        "/zh",
        () =>
          [...document.querySelectorAll("#featured-articles .home-featured__article")].filter((element) =>
            element.checkVisibility(),
          ).length === 4,
        { waitForCharacter: false },
      );
      articleCards = page.locator("#featured-articles .home-featured__article:visible");
      expect(await articleCards.locator(".article-card__title").allTextContents()).toEqual([
        "首页精选文章 1",
        "首页精选文章 3",
        "首页精选文章 4",
        "首页精选文章 6",
      ]);

      adminHtml = (await publicSite.fetchHtml("/admin/articles", { headers: { cookie: owner.cookieHeader } })).html;
      expect(adminHtml).toMatch(/5\s*\/\s*5/);
      form = extractHiddenFormFields(adminHtml, (markup) => markup.includes('value="add"'));
      response = await submitFormAction(
        publicSite.origin,
        "/admin/articles",
        form,
        { id: articleIds[4], intent: "add" },
        owner.cookieHeader,
      );
      expect(response.status, `撤下期间不能占用保留精选位置：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();
      expect(
        (await publicSite.prisma.article.findUnique({ where: { id: articleIds[4] }, select: { featuredRank: true } }))
          ?.featuredRank,
      ).toBeNull();

      articleEditor = (
        await publicSite.fetchHtml(`/admin/articles/${articleIds[1]}`, { headers: { cookie: owner.cookieHeader } })
      ).html;
      form = extractHiddenFormFields(articleEditor, (markup) => markup.includes('class="article-editor"'));
      response = await submitFormAction(
        publicSite.origin,
        `/admin/articles/${articleIds[1]}`,
        form,
        {
          intent: "publish",
          title: "首页精选文章 2",
          excerpt: "用于验证首页精选文章顺序。",
          bodyLanguage: "zh",
          body: "## 正文\n\n隔离数据库中的精选文章。",
          slug: articleIds[1],
        },
        owner.cookieHeader,
      );
      expect(response.status, `重新发布精选文章失败：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();

      await page.close();
      page = await context.newPage();
      await navigateToHome(
        page,
        "/zh",
        () =>
          [...document.querySelectorAll("#featured-articles .article-card__title")].find((element) =>
            element.checkVisibility(),
          )?.textContent === "首页精选文章 2",
        { waitForCharacter: false },
      );
      articleCards = page.locator("#featured-articles .home-featured__article:visible");
      expect(await articleCards.locator(".article-card__title").first().textContent()).toBe("首页精选文章 2");

      adminHtml = (
        await publicSite.fetchHtml(`/admin/projects/${projectIds[1]}`, { headers: { cookie: owner.cookieHeader } })
      ).html;
      form = extractHiddenFormFields(
        adminHtml,
        (markup) =>
          markup.includes('class="admin-project-action"') &&
          markup.includes(`name="id" value="${projectIds[1]}"`) &&
          markup.includes("撤下作品"),
      );
      response = await submitFormAction(
        publicSite.origin,
        `/admin/projects/${projectIds[1]}`,
        form,
        { id: projectIds[1] },
        owner.cookieHeader,
      );
      expect(response.status, `撤下精选作品失败：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();

      await page.close();
      page = await context.newPage();
      await navigateToHome(
        page,
        "/zh",
        () =>
          [...document.querySelectorAll("#featured-projects .works-card")].filter((element) => element.checkVisibility())
            .length === 2,
        { waitForCharacter: false },
      );
      homeProjects = page.locator("#featured-projects .works-card:visible");
      expect(await homeProjects.locator(".works-card__title").allTextContents()).toEqual([
        "首页精选作品 1",
        "首页精选作品 3",
      ]);

      adminHtml = (
        await publicSite.fetchHtml(`/admin/projects/${projectIds[1]}`, { headers: { cookie: owner.cookieHeader } })
      ).html;
      form = extractHiddenFormFields(
        adminHtml,
        (markup) =>
          markup.includes('class="admin-project-action"') &&
          markup.includes(`name="id" value="${projectIds[1]}"`) &&
          markup.includes("重新发布"),
      );
      response = await submitFormAction(
        publicSite.origin,
        `/admin/projects/${projectIds[1]}`,
        form,
        { id: projectIds[1] },
        owner.cookieHeader,
      );
      expect(response.status, `重新发布精选作品失败：${response.status}`).toBeLessThan(400);
      await response.arrayBuffer();

      await page.close();
      page = await context.newPage();
      await navigateToHome(
        page,
        "/zh",
        () =>
          [...document.querySelectorAll("#featured-projects .works-card__title")].find((element) =>
            element.checkVisibility(),
          )?.textContent === "首页精选作品 2",
        { waitForCharacter: false },
      );
      homeProjects = page.locator("#featured-projects .works-card:visible");
      expect(await homeProjects.locator(".works-card__title").first().textContent()).toBe("首页精选作品 2");
    } finally {
      await context?.close();
      await publicSite.stopServer();
      await owner.cleanup();
      await publicSite.prisma.article.deleteMany({ where: { id: { in: articleIds } } });
      await publicSite.prisma.project.deleteMany({ where: { id: { in: projectIds } } });
      await publicSite.prisma.article.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
      await publicSite.prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
      for (const article of articleRanks) {
        await publicSite.prisma.article.update({
          where: { id: article.id },
          data: { featuredRank: article.featuredRank },
        });
      }
      for (const project of projectRanks) {
        await publicSite.prisma.project.update({
          where: { id: project.id },
          data: { featuredRank: project.featuredRank },
        });
      }
      await publicSite.startServer({ authenticated: false });
    }
  });
});
