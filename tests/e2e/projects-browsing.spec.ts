import { expect, test } from "./fixtures/public-site.ts";
import { expectAlertConfirmation, extractHiddenFormFields, submitFormAction } from "./helpers/admin-actions.ts";
import { openPublicMenu, renderHtmlWhenVisible } from "./helpers/bilingual.ts";

test.describe("公开作品列表、站内作品详情与作品生命周期", () => {
  test.describe.configure({ mode: "default" });

  test("从作品列表与详情返回首页时作品入口保持同行", async ({ publicSite, newContext }) => {
    test.setTimeout(90_000);
    const projectRanks = await publicSite.prisma.project.findMany({
      where: { featuredRank: { not: null } },
      select: { id: true, featuredRank: true },
    });
    let context: Awaited<ReturnType<typeof newContext>> | undefined;

    try {
      await publicSite.prisma.project.updateMany({
        where: { featuredRank: { not: null } },
        data: { featuredRank: null },
      });
      await publicSite.prisma.project.update({ where: { id: "http-internal" }, data: { featuredRank: 1 } });
      await publicSite.prisma.project.update({
        where: { id: "http-project-featured-valid" },
        data: { featuredRank: 2 },
      });
      await publicSite.restartServer({ authenticated: false });

      context = await newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
      context.setDefaultTimeout(15_000);
      const page = await context.newPage();

      async function navigateFromMenu(index: number, pathname: string) {
        const menu = await openPublicMenu(page);
        await menu.locator(".public-menu__links a").nth(index).click();
        await page.waitForURL((url) => url.pathname === pathname);
      }

      async function assertProjectLinks(locale: "zh" | "en") {
        const expectedHref = `/${locale}/projects/http-internal`;
        const snapshot = await page.waitForFunction((internalHref) => {
          const links = [...document.querySelectorAll("#featured-projects .project-showcase__open")].filter((element) =>
            element.checkVisibility(),
          );
          const rows: Array<{
            href: string | null;
            target: string | null;
            rel: string | null;
            display: string;
            direction: string;
            labelCenterY: number;
            arrowCenterY: number;
          }> = [];
          for (const link of links) {
            const label = [...link.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
            const arrow = link.querySelector("svg");
            if (!label || !arrow) return false;
            const range = document.createRange();
            range.selectNodeContents(label);
            const labelRect = range.getBoundingClientRect();
            const arrowRect = arrow.getBoundingClientRect();
            const { display, flexDirection } = getComputedStyle(link);
            if (!display || !labelRect.height || !arrowRect.height) return false;
            rows.push({
              href: link.getAttribute("href"),
              target: link.getAttribute("target"),
              rel: link.getAttribute("rel"),
              display,
              direction: flexDirection,
              labelCenterY: labelRect.top + labelRect.height / 2,
              arrowCenterY: arrowRect.top + arrowRect.height / 2,
            });
          }
          return (
            rows.some(({ href }) => href === internalHref) &&
            rows.some(({ href }) => Boolean(href?.startsWith("https://"))) &&
            rows
          );
        }, expectedHref);

        const layouts = (await snapshot.jsonValue()) as Array<{
          href: string | null;
          target: string | null;
          rel: string | null;
          display: string;
          direction: string;
          labelCenterY: number;
          arrowCenterY: number;
        }>;
        await snapshot.dispose();

        for (const layout of layouts) {
          if (layout.href?.startsWith("https://")) {
            expect(layout.target).toBe("_blank");
            expect(layout.rel).toBe("noopener noreferrer");
          }
          expect(layout.display, JSON.stringify(layout)).toBe("inline-flex");
          expect(layout.direction, JSON.stringify(layout)).toBe("row");
          expect(Math.abs(layout.labelCenterY - layout.arrowCenterY), JSON.stringify(layout)).toBeLessThan(4);
        }
      }

      await page.goto("/zh");
      await assertProjectLinks("zh");

      await page.goto("/zh/projects");
      await page.locator(".works-grid:visible").waitFor();
      await navigateFromMenu(0, "/zh");
      await assertProjectLinks("zh");

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/en/projects/http-internal");
      await page.locator(".content-reading__back:visible").waitFor();
      await navigateFromMenu(0, "/en");
      await assertProjectLinks("en");
    } finally {
      await context?.close();
      await publicSite.prisma.project.updateMany({
        where: { featuredRank: { not: null } },
        data: { featuredRank: null },
      });
      for (const { id, featuredRank } of projectRanks) {
        await publicSite.prisma.project.update({ where: { id }, data: { featuredRank } });
      }
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test("有内容的列表入口定位后不揭开页脚", async ({ newContext }) => {
    test.setTimeout(60_000);
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const context = await newContext({ viewport, reducedMotion: "reduce" });
      try {
        const page = await context.newPage();
        for (const [path, label, target] of [
          ["articles", "全部文章", "#articles-index-title"],
          ["projects", "浏览所有作品", "#works-grid"],
        ] as const) {
          await page.goto(`/zh/${path}`);
          await page.getByRole("link", { name: label, exact: true }).first().click();
          await page.waitForURL(new RegExp(`${target}$`));
          expect(await page.locator(target).isVisible()).toBe(true);
          expect(
            await page
              .locator(".public-content")
              .evaluate((content) => content.getBoundingClientRect().bottom >= innerHeight - 1),
          ).toBe(true);
        }
      } finally {
        await context.close();
      }
    }
  });

  test("作品为空时首屏入口仍可通过键盘到达内容区，页脚位于首屏之外", async ({ publicSite, newContext }) => {
    test.setTimeout(120_000);
    const published = await publicSite.prisma.project.findMany({
      where: { status: "PUBLISHED" },
      select: { id: true },
    });

    try {
      await publicSite.prisma.project.updateMany({
        where: { status: "PUBLISHED" },
        data: { status: "WITHDRAWN" },
      });
      await publicSite.restartServer({ authenticated: false });

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
      ]) {
        const context = await newContext({ viewport, reducedMotion: "reduce" });
        try {
          const page = await context.newPage();
          await page.goto("/zh/projects");
          const link = page.getByRole("link", { name: "浏览所有作品" });
          await link.focus();
          await page.keyboard.press("Enter");
          await page.waitForURL(/#works-grid$/);
          expect(await page.locator("#works-grid").innerText()).toMatch(
            /作品还在整理\s+新的作品整理完成后会在这里出现。/,
          );
          const position = await page.locator(".public-content").evaluate((content) => ({
            bottom: content.getBoundingClientRect().bottom,
            height: innerHeight,
            target: document.querySelector("#works-grid")!.getBoundingClientRect().top,
          }));
          expect(position.bottom, `跳转后不应露出页脚：${JSON.stringify(position)}`).toBeGreaterThanOrEqual(
            position.height - 1,
          );
          await page.evaluate(() => window.scrollTo(0, 0));
          expect(
            await page.locator("footer").first().evaluate((footer) => footer.getBoundingClientRect().top >= window.innerHeight),
          ).toBe(true);
        } finally {
          await context.close();
        }
      }
    } finally {
      await publicSite.prisma.project.updateMany({
        where: { id: { in: published.map(({ id }) => id) } },
        data: { status: "PUBLISHED" },
      });
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test("作品列表等待数据时展示骨架屏，释放后显示作品", async ({ publicSite, newContext }) => {
    test.setTimeout(120_000);
    await publicSite.restartServer({ authenticated: false });

    let unlock: () => void = () => {};
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const release = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const transaction = publicSite.prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('LOCK TABLE "Project" IN ACCESS EXCLUSIVE MODE');
        locked();
        await release;
      },
      { timeout: 60_000 },
    );

    await ready;
    const context = await newContext();
    try {
      const page = await context.newPage();
      await page.goto("/zh/projects", { waitUntil: "commit" });
      await page.getByLabel("正在加载作品").waitFor({ timeout: 20_000 });
      unlock();
      await transaction;
      await page.getByText("测试内链作品").first().waitFor({ timeout: 20_000 });
    } finally {
      unlock();
      await transaction.catch(() => {});
      await context.close();
    }
  });

  test("作品读取失败时可在内容区重试并恢复列表", async ({ publicSite, newContext }) => {
    test.setTimeout(120_000);
    await publicSite.restartServer({ authenticated: false });
    const context = await newContext({ reducedMotion: "reduce" });

    try {
      await publicSite.prisma.$executeRawUnsafe('ALTER TABLE "Project" RENAME TO "Project_unavailable"');
      const page = await context.newPage();
      await page.goto("/zh/projects");
      await page.getByText("作品加载失败，请重试。").waitFor({ timeout: 15_000 });
      expect(await page.getByRole("link", { name: "浏览所有作品" }).getAttribute("href")).toBe("#works-grid");

      await publicSite.prisma.$executeRawUnsafe('ALTER TABLE "Project_unavailable" RENAME TO "Project"');
      await page.getByRole("button", { name: "重试" }).click();
      await page.getByText("测试内链作品").first().waitFor({ timeout: 30_000 });
    } finally {
      await publicSite.prisma
        .$executeRawUnsafe('ALTER TABLE IF EXISTS "Project_unavailable" RENAME TO "Project"')
        .catch(() => {});
      await context.close();
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test(
    "作品列表区分站内详情与外部页面，并按首次发布时间倒序展示",
    { tag: ["@smoke"] },
    async ({ browser, publicSite }) => {
      const { response, html } = await renderHtmlWhenVisible(
        browser,
        publicSite.origin,
        "/zh/projects",
        "测试内链作品",
      );

      expect(
        response?.status(),
        `作品列表失败：${response?.status()}\n${html.slice(0, 1000)}\n${publicSite.serverOutput.slice(-4000)}`,
      ).toBe(200);
      expect(html).toMatch(/href="\/zh\/projects\/http-internal"/);
      expect(html).toMatch(/href="https:\/\/ego-valid\.example\/path"[^>]*target="_blank"/);
      expect(html).toMatch(/查看项目详情/);
      expect(html).toMatch(/外部网站/);
      expect(html).toMatch(/精选有效外链作品/);
      expect(html.indexOf("精选有效外链作品")).toBeLessThan(html.indexOf("测试内链作品"));
      expect(html).toMatch(/<nav\b[\s\S]*?href="\/zh\/projects"/);

      const englishResult = await renderHtmlWhenVisible(browser, publicSite.origin, "/en/projects", "Works");
      expect(englishResult.response?.status()).toBe(200);
      expect(englishResult.html).toMatch(/<h1[^>]*>Works<\/h1>/);
      expect(englishResult.html).toMatch(/View project details/);
      expect(englishResult.html).toMatch(/External site \(opens in a new tab\)/);
    },
  );

  test("历史空 slug 文章与无效作品目标不生成公开死链", async ({ browser, publicSite, newContext }) => {
    const originalRanks = await publicSite.prisma.project.findMany({
      where: { featuredRank: { not: null } },
      select: { id: true, featuredRank: true },
    });
    let didRestart = false;

    try {
      await publicSite.prisma.project.updateMany({
        where: { featuredRank: { not: null } },
        data: { featuredRank: null },
      });
      for (const [id, featuredRank] of [
        ["http-project-invalid-external", 1],
        ["http-project-no-date", 2],
        ["http-project-empty-slug", 3],
        ["http-project-invalid-slug", 4],
        ["http-project-featured-valid", 5],
      ] as const) {
        await publicSite.prisma.project.update({ where: { id }, data: { featuredRank } });
      }
      await publicSite.restartServer({ authenticated: false });
      didRestart = true;

      const articleResult = await renderHtmlWhenVisible(browser, publicSite.origin, "/zh/articles", "AI 技术文章");
      const projectsResult = await renderHtmlWhenVisible(
        browser,
        publicSite.origin,
        "/zh/projects",
        "精选有效外链作品",
      );
      const homeResult = await renderHtmlWhenVisible(browser, publicSite.origin, "/zh", "精选有效外链作品");

      const { response: articleResponse, html: articlesHtml } = articleResult;
      const { response: projectsResponse, html: projectsHtml } = projectsResult;
      const { response: homeResponse, html: homeHtml } = homeResult;

      expect(articleResponse?.status()).toBe(200);
      expect(articlesHtml).not.toMatch(/空地址历史文章|空地址标签|历史非法 slug 文章|非法 slug 标签/);

      const searchContext = await newContext();
      try {
        const invalidArticleSearchPage = await searchContext.newPage();
        const searchResponse = await invalidArticleSearchPage.goto(
          `/zh/articles?q=${encodeURIComponent("历史非法")}`,
        );
        await invalidArticleSearchPage.waitForFunction(
          () => {
            const main = document.querySelector("main.articles-index");
            return main && !main.hasAttribute("aria-busy");
          },
          null,
          { timeout: 30_000 },
        );
        expect(searchResponse?.status()).toBe(200);
        expect(await invalidArticleSearchPage.content()).not.toMatch(/历史非法 slug 文章/);
      } finally {
        await searchContext.close();
      }

      const sitemap = await (await publicSite.fetchPath("/sitemap.xml")).text();
      expect(sitemap).not.toMatch(/ego\/invalid|http-article-invalid-slug/);
      expect(projectsResponse?.status()).toBe(200);
      expect(homeResponse?.status()).toBe(200);
      expect(projectsHtml).not.toMatch(/无效外链作品|缺发布时间外链|空地址站内作品|非法 slug 站内作品/);
      expect(projectsHtml).not.toMatch(
        /href="http:ego-missing-route"|href="\/ego-missing-route"|href="\/zh\/projects\/ego\/invalid"/,
      );
      expect(projectsHtml).toMatch(/href="https:\/\/ego-valid\.example\/path"[^>]*target="_blank"/);
      expect(homeHtml).not.toMatch(
        /href="http:ego-missing-route"|href="\/ego-missing-route"|href="\/zh\/ego-missing-route"|href="\/zh\/projects\/ego\/invalid"|非法 slug 站内作品|历史非法 slug 文章/,
      );
      expect(homeHtml).toMatch(/href="https:\/\/ego-valid\.example\/path"[^>]*target="_blank"/);
    } finally {
      await publicSite.prisma.project.updateMany({
        where: { featuredRank: { not: null } },
        data: { featuredRank: null },
      });
      for (const row of originalRanks) {
        await publicSite.prisma.project.update({ where: { id: row.id }, data: { featuredRank: row.featuredRank } });
      }
      if (didRestart) {
        await publicSite.restartServer({ authenticated: false });
      }
    }
  });

  test("站内作品详情呈现 Markdown 和已配置的外部访问入口", { tag: ["@smoke"] }, async ({ publicSite }) => {
    const { response, html } = await publicSite.fetchHtml("/zh/projects/http-internal");

    expect(
      response.status,
      `站内详情失败：${response.status}\n${html.slice(0, 1000)}\n${publicSite.serverOutput.slice(-4000)}`,
    ).toBe(200);
    expect(html).toMatch(/<h1[^>]*>测试内链作品<\/h1>/);
    expect(html).toMatch(/<h2[^>]*>项目背景<\/h2>/);
    expect(html).toMatch(/这是通过 HTTP 验证的项目正文。/);
    expect(html).toMatch(/href="https:\/\/trace\.example"[^>]*target="_blank"/);

    const { response: englishResponse, html: englishHtml } = await publicSite.fetchHtml("/en/projects/http-internal");
    expect(englishResponse.status).toBe(200);
    expect(englishHtml).toMatch(/<html[^>]*lang="en"/);
    expect(englishHtml).toMatch(/Visit project/);
    expect(englishHtml).toMatch(/<article[^>]*lang="zh"/);
  });

  test("无效、草稿、撤下和外链作品的站内详情均返回 HTTP 404", async ({ publicSite }) => {
    for (const slug of ["missing-project", "side-project", "http-withdrawn", "personal-website"]) {
      const response = await publicSite.fetchPath(`/zh/projects/${slug}`);
      expect(
        response.status,
        `${slug} 应返回 HTTP 404；收到 ${response.status}\n${publicSite.serverOutput.slice(-4000)}`,
      ).toBe(404);
    }
  });

  test("站长可保存不完整草稿、确认发布、撤下并按原地址重新发布", async ({ publicSite, newContext }) => {
    test.setTimeout(90_000);
    const owner = await publicSite.createSessionCookie({
      name: "作品测试站长",
      idPrefix: "project-lifecycle-owner",
    });

    let browserContext: Awaited<ReturnType<typeof newContext>> | undefined;
    let draftId: string | undefined;

    try {
      await publicSite.restartServer({ authenticated: true });

      const { response: adminResponse, html: adminHtml } = await publicSite.fetchHtml("/admin/projects", {
        headers: { cookie: owner.cookieHeader },
      });
      expect(adminResponse.status).toBe(200);
      expect(adminHtml).toMatch(/作品管理/);

      const { html: newProjectHtml } = await publicSite.fetchHtml("/admin/projects/new", {
        headers: { cookie: owner.cookieHeader },
      });
      const newDraftForm = extractHiddenFormFields(newProjectHtml, (form) =>
        form.includes('class="admin-project-form"'),
      );
      const saveDraft = await submitFormAction(
        publicSite.origin,
        "/admin/projects/new",
        newDraftForm,
        {
          id: "",
          slug: "http-actions-draft",
          name: "HTTP 操作作品",
          description: "",
          type: "",
          cardTarget: "INTERNAL",
          url: "",
          coverImage: "",
          body: "",
          contentLanguage: "",
        },
        owner.cookieHeader,
      );
      expect(saveDraft.status, `保存草稿失败：${saveDraft.status}`).toBeLessThan(400);

      const draft = await publicSite.prisma.project.findUnique({ where: { slug: "http-actions-draft" } });
      expect(draft, "不完整作品应保存为草稿").toBeTruthy();
      expect(draft!.status).toBe("DRAFT");
      draftId = draft!.id;

      const editorPath = `/admin/projects/${draft!.id}`;
      expect(new URL(saveDraft.headers.get("location")!, publicSite.origin).pathname).toBe(editorPath);

      browserContext = await newContext();
      await publicSite.addSessionCookie(browserContext, owner.token);
      const adminPage = await browserContext.newPage();

      await adminPage.goto("/admin/projects");
      await adminPage.getByRole("row").filter({ hasText: draft!.slug }).getByRole("button", { name: "操作" }).click();
      await adminPage.getByRole("menuitem", { name: "编辑" }).click();
      await adminPage.waitForURL(`**${editorPath}`);

      await adminPage.getByRole("button", { name: "确认地址并发布" }).click();
      const publishDialog = adminPage.getByRole("alertdialog");
      await publishDialog.waitFor();
      expect(await publishDialog.innerText()).toMatch(/http-actions-draft/);
      await adminPage.keyboard.press("Escape");
      await publishDialog.waitFor({ state: "hidden" });

      await expectAlertConfirmation(
        adminPage,
        adminPage.getByRole("button", { name: "确认地址并发布" }),
        "请确认作品地址为“http-actions-draft”。首次发布后地址和首次发布时间将固定。",
      );

      const target = adminPage.getByRole("combobox", { name: "卡片主入口" });
      await target.focus();
      await adminPage.keyboard.press("Enter");
      await adminPage.getByRole("option", { name: "外部页面" }).click();
      expect(await target.innerText()).toMatch(/外部页面/);

      await adminPage.getByRole("button", { name: "确认地址并发布" }).click();
      await adminPage.getByRole("alertdialog").getByRole("button", { name: "确认", exact: true }).click();
      await adminPage.getByRole("status").filter({ hasText: "发布前请补齐" }).waitFor();

      const getForm = async (predicate: (markup: string) => boolean) => {
        const { html } = await publicSite.fetchHtml(editorPath, { headers: { cookie: owner.cookieHeader } });
        return extractHiddenFormFields(html, predicate);
      };

      let publishForm = await getForm(
        (form) =>
          form.includes('class="admin-project-action"') &&
          form.includes(`name="id" value="${draft!.id}"`) &&
          form.includes("确认地址并发布"),
      );
      const invalidPublish = await submitFormAction(
        publicSite.origin,
        editorPath,
        publishForm,
        { id: draft!.id },
        owner.cookieHeader,
      );
      expect(invalidPublish.status, `无效发布请求失败：${invalidPublish.status}`).toBeLessThan(400);
      await invalidPublish.arrayBuffer();
      let project = await publicSite.prisma.project.findUnique({ where: { id: draft!.id } });
      expect(project?.status, "缺少必填字段时不得发布").toBe("DRAFT");

      let editForm = await getForm(
        (form) => form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft!.id}"`),
      );
      const invalidExternalDraft = await submitFormAction(
        publicSite.origin,
        editorPath,
        editForm,
        {
          id: draft!.id,
          slug: "http-actions-published",
          name: "HTTP 操作作品",
          description: "用于验证发布和撤下流程。",
          type: "实验项目",
          cardTarget: "EXTERNAL",
          url: "http:ego-missing-route",
          coverImage: "",
          body: "## 正文\n\n已完成发布所需内容。",
          contentLanguage: "zh",
        },
        owner.cookieHeader,
      );
      expect(invalidExternalDraft.status).toBeLessThan(400);
      await invalidExternalDraft.arrayBuffer();

      publishForm = await getForm(
        (form) =>
          form.includes('class="admin-project-action"') &&
          form.includes(`name="id" value="${draft!.id}"`) &&
          form.includes("确认地址并发布"),
      );
      const invalidExternalPublish = await submitFormAction(
        publicSite.origin,
        editorPath,
        publishForm,
        { id: draft!.id },
        owner.cookieHeader,
      );
      expect(invalidExternalPublish.status).toBeLessThan(400);
      await invalidExternalPublish.arrayBuffer();
      project = await publicSite.prisma.project.findUnique({ where: { id: draft!.id } });
      expect(project?.status, "发布规则应拒绝卡片校验器判定无效的 URL").toBe("DRAFT");
      expect(project?.firstPublishedAt).toBeNull();

      editForm = await getForm(
        (form) => form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft!.id}"`),
      );
      const saveCompleteDraft = await submitFormAction(
        publicSite.origin,
        editorPath,
        editForm,
        {
          id: draft!.id,
          slug: "http-actions-published",
          name: "HTTP 操作作品",
          description: "用于验证发布和撤下流程。",
          type: "实验项目",
          cardTarget: "INTERNAL",
          url: "https://trace.example/project",
          coverImage: "",
          body: "## 正文\n\n已完成发布所需内容。",
          contentLanguage: "zh",
        },
        owner.cookieHeader,
      );
      expect(saveCompleteDraft.status, `补齐草稿失败：${saveCompleteDraft.status}`).toBeLessThan(400);
      await saveCompleteDraft.arrayBuffer();

      publishForm = await getForm(
        (form) =>
          form.includes('class="admin-project-action"') &&
          form.includes(`name="id" value="${draft!.id}"`) &&
          form.includes("确认地址并发布"),
      );
      const publish = await submitFormAction(
        publicSite.origin,
        editorPath,
        publishForm,
        { id: draft!.id },
        owner.cookieHeader,
      );
      expect(publish.status, `发布失败：${publish.status}`).toBeLessThan(400);
      await publish.arrayBuffer();
      project = await publicSite.prisma.project.findUnique({ where: { id: draft!.id } });
      expect(project?.status).toBe("PUBLISHED");
      const firstPublishedAt = project?.firstPublishedAt;
      expect(firstPublishedAt instanceof Date).toBe(true);

      await adminPage.goto(editorPath);
      await expectAlertConfirmation(
        adminPage,
        adminPage.getByRole("button", { name: "保存并更新公开内容" }),
        "保存后会立即更新公开作品。确认继续吗？",
      );
      await expectAlertConfirmation(
        adminPage,
        adminPage.getByRole("button", { name: "撤下作品" }),
        "撤下后作品会立即从公开列表移除，站内地址将返回 404。确认撤下吗？",
      );

      const invalidUpdateForm = await getForm(
        (form) => form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft!.id}"`),
      );
      const invalidUpdate = await submitFormAction(
        publicSite.origin,
        editorPath,
        invalidUpdateForm,
        {
          id: draft!.id,
          slug: "http-actions-published",
          name: "HTTP 操作作品",
          description: "",
          type: "实验项目",
          cardTarget: "INTERNAL",
          url: "https://trace.example/project",
          coverImage: "",
          body: "## 正文\n\n已完成发布所需内容。",
          contentLanguage: "zh",
        },
        owner.cookieHeader,
      );
      expect(invalidUpdate.status, `拒绝无效更新失败：${invalidUpdate.status}`).toBeLessThan(400);
      await invalidUpdate.arrayBuffer();
      project = await publicSite.prisma.project.findUnique({ where: { id: draft!.id } });
      expect(project?.description, "无效更新不应覆盖公开内容").toBe("用于验证发布和撤下流程。");

      const withdrawForm = await getForm(
        (form) =>
          form.includes('class="admin-project-action"') &&
          form.includes(`name="id" value="${draft!.id}"`) &&
          form.includes("撤下作品"),
      );
      const withdraw = await submitFormAction(
        publicSite.origin,
        editorPath,
        withdrawForm,
        { id: draft!.id },
        owner.cookieHeader,
      );
      expect(withdraw.status, `撤下失败：${withdraw.status}`).toBeLessThan(400);
      await withdraw.arrayBuffer();
      project = await publicSite.prisma.project.findUnique({ where: { id: draft!.id } });
      expect(project?.status).toBe("WITHDRAWN");
      expect(project?.firstPublishedAt?.toISOString()).toBe(firstPublishedAt!.toISOString());

      const withdrawnDetail = await publicSite.fetchPath("/zh/projects/http-actions-published");
      expect(withdrawnDetail.status).toBe(404);
      const { html: withdrawnListHtml } = await publicSite.fetchHtml("/zh/projects");
      expect(withdrawnListHtml).not.toMatch(/http-actions-published/);

      publishForm = await getForm(
        (form) =>
          form.includes('class="admin-project-action"') &&
          form.includes(`name="id" value="${draft!.id}"`) &&
          form.includes("重新发布"),
      );
      const republish = await submitFormAction(
        publicSite.origin,
        editorPath,
        publishForm,
        { id: draft!.id },
        owner.cookieHeader,
      );
      expect(republish.status, `重新发布失败：${republish.status}`).toBeLessThan(400);
      await republish.arrayBuffer();
      project = await publicSite.prisma.project.findUnique({ where: { id: draft!.id } });
      expect(project?.status).toBe("PUBLISHED");
      expect(project?.slug).toBe("http-actions-published");
      expect(project?.firstPublishedAt?.toISOString()).toBe(firstPublishedAt!.toISOString());

      const publishedEditForm = await getForm(
        (form) => form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft!.id}"`),
      );
      const renamePublishedProject = await submitFormAction(
        publicSite.origin,
        editorPath,
        publishedEditForm,
        {
          id: draft!.id,
          slug: "changed-after-first-publish",
          name: "HTTP 操作作品",
          description: "用于验证发布和撤下流程。",
          type: "实验项目",
          cardTarget: "INTERNAL",
          url: "https://trace.example/project",
          coverImage: "",
          body: "## 正文\n\n已完成发布所需内容。",
          contentLanguage: "zh",
        },
        owner.cookieHeader,
      );
      expect(renamePublishedProject.status, `编辑已发布作品失败：${renamePublishedProject.status}`).toBeLessThan(400);
      await renamePublishedProject.arrayBuffer();
      project = await publicSite.prisma.project.findUnique({ where: { id: draft!.id } });
      expect(project?.slug, "首次发布后应保留作品地址").toBe("http-actions-published");
    } finally {
      await browserContext?.close();
      await publicSite.stopServer();
      if (draftId) {
        await publicSite.prisma.project.deleteMany({ where: { id: draftId } });
      }
      await owner.cleanup();
      await publicSite.startServer({ authenticated: false });
    }
  });
});
