import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures/public-site.ts";
import { extractHiddenFormFields, submitFormAction } from "./helpers/admin-actions.ts";

test.describe("站长文章标签管理、权限校验与发布冒烟", () => {
  test.describe.configure({ mode: "default" });

  test("站长可给文章关联和移除标签，公开主题列表即时更新", async ({ publicSite }) => {
    test.setTimeout(45_000);
    const owner = await publicSite.createSessionCookie({
      name: "文章标签验收站长",
      idPrefix: "tag-article-owner",
    });

    try {
      await publicSite.restartServer({ authenticated: true });
      const { response: editorResponse, html: editor } = await publicSite.fetchHtml("/admin/articles/new", {
        headers: { cookie: owner.cookieHeader },
      });
      expect(editorResponse.status).toBe(200);
      expect(editor).toMatch(/name="tagIds"/);
      expect(editor).toMatch(/AI/);

      const newArticleForm = extractHiddenFormFields(editor, (form) => form.includes('class="article-editor"'));
      const publishResponse = await submitFormAction(
        publicSite.origin,
        "/admin/articles/new",
        newArticleForm,
        {
          intent: "publish",
          title: "站长标签文章",
          excerpt: "通过后台关联主题标签。",
          bodyLanguage: "zh",
          body: "## 标签正文\n\n隔离数据库验收。",
          slug: "owner-tagged-article",
          tagIds: "http-tag-ai",
        },
        owner.cookieHeader,
      );
      expect(publishResponse.status, `发布带标签文章失败：${publishResponse.status}`).toBeLessThan(400);
      await publishResponse.arrayBuffer();

      let article = await publicSite.prisma.article.findUnique({
        where: { slug: "owner-tagged-article" },
        include: { tags: true },
      });
      expect(article?.tags.map((tag) => tag.name)).toEqual(["AI"]);

      const { html: topicListWithTag } = await publicSite.fetchHtml("/zh/articles?tag=http-tag-ai");
      expect(topicListWithTag).toMatch(/站长标签文章/);

      const { response: editResponse, html: editPage } = await publicSite.fetchHtml(
        `/admin/articles/${article?.id}`,
        { headers: { cookie: owner.cookieHeader } },
      );
      expect(editResponse.status).toBe(200);
      const editForm = extractHiddenFormFields(editPage, (form) => form.includes('class="article-editor"'));
      const saveResponse = await submitFormAction(
        publicSite.origin,
        `/admin/articles/${article?.id}`,
        editForm,
        {
          intent: "save",
          title: "站长标签文章",
          excerpt: "通过后台关联主题标签。",
          bodyLanguage: "zh",
          body: "## 标签正文\n\n隔离数据库验收。",
          slug: "owner-tagged-article",
        },
        owner.cookieHeader,
      );
      expect(saveResponse.status, `移除文章标签失败：${saveResponse.status}`).toBeLessThan(400);
      await saveResponse.arrayBuffer();

      article = await publicSite.prisma.article.findUnique({
        where: { slug: "owner-tagged-article" },
        include: { tags: true },
      });
      expect(article?.status).toBe("PUBLISHED");
      expect(article?.tags.length).toBe(0);

      const { html: topicListAfterRemove } = await publicSite.fetchHtml("/zh/articles?tag=http-tag-ai");
      expect(topicListAfterRemove).not.toMatch(/站长标签文章/);
      const { html: allArticles } = await publicSite.fetchHtml("/zh/articles");
      expect(allArticles).toMatch(/站长标签文章/);
    } finally {
      await publicSite.stopServer();
      await publicSite.prisma.article.deleteMany({ where: { slug: "owner-tagged-article" } });
      await owner.cleanup();
      await publicSite.startServer({ authenticated: false });
    }
  });

  test(
    "站长可新增、改名、移除标签，未授权请求不能修改",
    { tag: ["@smoke"] },
    async ({ publicSite, newContext }) => {
      test.setTimeout(90_000);
      const owner = await publicSite.createSessionCookie({
        name: "标签验收站长",
        idPrefix: "tag-owner",
      });
      const visitor = await publicSite.createSessionCookie({
        email: "tag-visitor@example.test",
        name: "标签验收访客",
        idPrefix: "tag-visitor",
      });

      try {
        await publicSite.restartServer({ authenticated: true });
        const initialTagCount = await publicSite.prisma.tag.count();

        for (const cookie of [undefined, visitor.cookieHeader]) {
          const response = await publicSite.fetchPath("/admin/articles/tags", {
            headers: cookie ? { cookie } : {},
            redirect: "manual",
          });
          expect(
            [303, 307, 404].includes(response.status),
            `未授权读取后台标签应被拒绝，收到 ${response.status}`,
          ).toBe(true);
        }

        const { response: pageResponse, html: pageHtml } = await publicSite.fetchHtml("/admin/articles/tags", {
          headers: { cookie: owner.cookieHeader },
        });
        expect(pageResponse.status).toBe(200);
        expect(pageHtml).toMatch(/标签管理/);

        const tagContext = await newContext({ viewport: { width: 390, height: 844 } });
        await publicSite.addSessionCookie(tagContext, owner.token);
        const tagPage = await tagContext.newPage();

        try {
          for (const viewport of [
            { width: 1440, height: 900 },
            { width: 390, height: 844 },
          ]) {
            await tagPage.setViewportSize(viewport);
            const actions: Array<{ height: number; fontSize: string; borderRadius: string }> = [];
            for (const [path, role, name] of [
              ["/admin/articles", "link", "新建文章"],
              ["/admin/projects", "link", "新建作品"],
              ["/admin/articles/tags", "button", "新增标签"],
            ] as const) {
              await tagPage.goto(path);
              const action = tagPage.getByRole(role, { name, exact: true });
              const { contrast, ...appearance } = await action.evaluate((element) => {
                const style = getComputedStyle(element);
                const context2d = document.createElement("canvas").getContext("2d")!;
                const luminance = (color: string) => {
                  context2d.clearRect(0, 0, 1, 1);
                  context2d.fillStyle = color;
                  context2d.fillRect(0, 0, 1, 1);
                  const [red, green, blue] = Array.from(
                    context2d.getImageData(0, 0, 1, 1).data.slice(0, 3),
                    (value) => {
                      const channel = value / 255;
                      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
                    },
                  );
                  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
                };
                const foreground = luminance(style.color);
                const background = luminance(style.backgroundColor);
                return {
                  contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
                  height: element.getBoundingClientRect().height,
                  fontSize: style.fontSize,
                  borderRadius: style.borderRadius,
                };
              });
              expect(
                contrast,
                `${viewport.width}px ${name} 的文字对比度应至少为 4.5，收到 ${contrast}`,
              ).toBeGreaterThanOrEqual(4.5);
              actions.push(appearance);
              if (role === "link" && viewport.width === 390) {
                await action.press("Enter");
                await tagPage.waitForURL(`${publicSite.origin}${path}/new`);
              }
            }
            expect(actions, `${viewport.width}px 的三个新建入口应使用相同尺寸`).toEqual(actions.map(() => actions[0]));
          }

          await tagPage.getByRole("button", { name: "新增标签" }).focus();
          await tagPage.getByRole("button", { name: "新增标签" }).press("Enter");
          const dialog = tagPage.getByRole("dialog");
          const createForm = extractHiddenFormFields(await dialog.innerHTML(), (form) => form.includes('value="create"'));
          for (const cookie of [undefined, visitor.cookieHeader]) {
            const response = await submitFormAction(
              publicSite.origin,
              "/admin/articles/tags",
              createForm,
              { name: `未授权标签-${cookie ? "visitor" : "anonymous"}` },
              cookie,
            );
            expect(response.status).not.toBe(200);
            await response.arrayBuffer();
            expect(await publicSite.prisma.tag.count()).toBe(initialTagCount);
          }

          await dialog.getByRole("textbox").fill("临时主题");
          await dialog.getByRole("button", { name: "新增标签" }).click();
          const row = tagPage.getByRole("row", { name: /临时主题/ });
          await row.getByRole("button", { name: "改名" }).click();
          await dialog.getByRole("textbox").fill("工程实践");
          await dialog.getByRole("button", { name: "保存名称" }).click();
          await tagPage.getByRole("row", { name: /工程实践/ }).waitFor();
          expect(await tagPage.getByRole("table").count()).toBe(1);
          expect(await tagPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

          await tagPage.getByRole("row", { name: /AI/ }).getByRole("button", { name: "改名" }).click();
          await dialog.getByRole("textbox").fill("人工智能");
          await dialog.getByRole("button", { name: "保存名称" }).click();
          await tagPage.getByRole("row", { name: /人工智能/ }).waitFor();
          expect((await publicSite.fetchHtml("/zh/articles/http-article-ai")).html).toMatch(/人工智能/);

          await tagPage.getByRole("row", { name: /人工智能/ }).getByRole("button", { name: "移除" }).click();
          const removeAiResponse = tagPage.waitForResponse(
            (response) => response.request().method() === "POST" && response.url().includes("/admin/articles/tags"),
          );
          await dialog.getByRole("button", { name: "移除" }).click();
          await removeAiResponse;

          await tagPage.getByRole("row", { name: /工程实践/ }).waitFor();
          await tagPage.getByRole("row", { name: /工程实践/ }).getByRole("button", { name: "移除" }).click();
          const removeCreatedResponse = tagPage.waitForResponse(
            (response) => response.request().method() === "POST" && response.url().includes("/admin/articles/tags"),
          );
          await dialog.getByRole("button", { name: "移除" }).click();
          await removeCreatedResponse;
          await tagPage.getByRole("status").filter({ hasText: "标签已移除" }).waitFor();
        } finally {
          await tagContext.close();
        }

        expect(await publicSite.prisma.tag.findUnique({ where: { name: "工程实践" } })).toBeNull();
        const remainingArticle = await publicSite.prisma.article.findUnique({
          where: { id: "http-article-ai" },
          include: { tags: true },
        });
        expect(remainingArticle?.status).toBe("PUBLISHED");
        expect(remainingArticle?.tags.length).toBe(0);

        const { html: publicList } = await publicSite.fetchHtml("/zh/articles");
        expect(publicList).toMatch(/AI 技术文章/);
        expect(publicList).not.toMatch(/人工智能/);

        const { html: staleTag } = await publicSite.fetchHtml("/zh/articles?tag=http-tag-ai");
        expect(staleTag).toMatch(/所选标签已失效/);
      } finally {
        await publicSite.stopServer();
        await publicSite.prisma.tag.deleteMany({ where: { name: { in: ["临时主题", "工程实践", "人工智能"] } } });
        await publicSite.prisma.tag.upsert({
          where: { id: "http-tag-ai" },
          create: { id: "http-tag-ai", name: "AI" },
          update: { name: "AI" },
        });
        await publicSite.prisma.article.update({
          where: { id: "http-article-ai" },
          data: { tags: { connect: { id: "http-tag-ai" } } },
        });
        await owner.cleanup();
        await visitor.cleanup();
        await publicSite.startServer({ authenticated: false });
      }
    },
  );

  test(
    "站长可通过编辑页发布草稿，匿名访客随后能打开文章",
    { tag: ["@smoke"] },
    async ({ publicSite, newContext }) => {
      test.setTimeout(90_000);
      const slug = `article-smoke-${randomUUID()}`;
      const title = "发布验收文章";
      const owner = await publicSite.createSessionCookie({
        name: "发布验收站长",
        idPrefix: "publish-smoke-owner",
      });

      let ownerContext: Awaited<ReturnType<typeof newContext>> | undefined;
      let visitorContext: Awaited<ReturnType<typeof newContext>> | undefined;
      let draftId: string | undefined;

      try {
        await publicSite.restartServer({ authenticated: true });
        ownerContext = await newContext();
        await publicSite.addSessionCookie(ownerContext, owner.token);

        const editor = await ownerContext.newPage();
        await editor.goto("/admin/articles/new");
        await editor.getByLabel("标题", { exact: true }).fill(title);
        await editor.getByLabel("摘要", { exact: true }).fill("文章发布流程验收摘要。");
        await editor.getByRole("combobox", { name: "正文语言" }).click();
        await editor.getByRole("option", { name: "简体中文" }).click();
        await editor.getByLabel("正文 Markdown").fill("## 发布验收正文");
        await editor.getByRole("button", { name: "保存草稿" }).click();
        await editor.waitForURL((url) => url.pathname.startsWith("/admin/articles/") && !url.pathname.endsWith("/new"));
        // 等待草稿编辑页完成路由切换与挂载，避免软导航过程中命中旧新建页的表单控件。
        await editor.getByRole("heading", { name: title, exact: true }).waitFor();
        draftId = new URL(editor.url()).pathname.split("/").at(-1);

        visitorContext = await newContext({ reducedMotion: "reduce" });
        const publicPath = `/zh/articles/${slug}`;
        expect((await visitorContext.request.get(publicPath)).status()).toBe(404);

        await editor.getByLabel("文章网址").fill(slug);
        await editor.getByRole("button", { name: "发布文章" }).click();
        await editor.getByRole("alertdialog").getByRole("button", { name: "发布文章" }).click();
        const publicLink = editor.getByRole("link", { name: "查看公开页面" });
        const publishError = editor.locator(".article-editor").getByRole("alert");
        await publicLink.or(publishError).first().waitFor();
        expect(await publishError.allTextContents()).toEqual([]);
        expect(await publicLink.getAttribute("href")).toBe(publicPath);

        const visitor = await visitorContext.newPage();
        const response = await visitor.goto(publicPath);
        expect(response?.status()).toBe(200);
        await visitor.getByRole("heading", { name: title, exact: true }).waitFor();
      } finally {
        await ownerContext?.close();
        await visitorContext?.close();
        await publicSite.stopServer();
        if (draftId) {
          await publicSite.prisma.article.deleteMany({ where: { id: draftId } });
        }
        await owner.cleanup();
        await publicSite.startServer({ authenticated: false });
      }
    },
  );
});
