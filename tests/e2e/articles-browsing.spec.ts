import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures/public-site.ts";
import { extractHiddenFormFields, submitFormAction } from "./helpers/admin-actions.ts";
import { settleScroll, switchLocale } from "./helpers/bilingual.ts";

test.describe("公开站文章浏览、筛选与阅读状态", () => {
  test.describe.configure({ mode: "default" });

  test("访客可从列表或详情标签进入该主题，并清除失效标签", async ({ publicSite }) => {
    for (const locale of ["zh", "en"] as const) {
      const { response: listResponse, html: list } = await publicSite.fetchHtml(`/${locale}/articles`);
      expect(listResponse.status).toBe(200);
      expect(list).toMatch(/AI 技术文章/);
      expect(list).toMatch(/未筛选的写作文章/);
      expect(list).toMatch(/src="\/images\/prototype\/article-list\/fragment\.webp"/);

      const { response: filteredResponse, html: filtered } = await publicSite.fetchHtml(
        `/${locale}/articles?tag=http-tag-ai`,
      );
      expect(filteredResponse.status).toBe(200);
      expect(filtered).toMatch(/AI 技术文章/);
      expect(filtered).not.toMatch(/未筛选的写作文章/);
      expect(filtered).toMatch(new RegExp(`href="/${locale}/articles\\?tag=http-tag-ai"`));

      const { response: detailResponse, html: detail } = await publicSite.fetchHtml(
        `/${locale}/articles/http-article-ai`,
      );
      expect(detailResponse.status).toBe(200);
      expect(detail).toMatch(new RegExp(`href="/${locale}/articles\\?tag=http-tag-ai"`));

      const { response: invalidResponse, html: invalid } = await publicSite.fetchHtml(
        `/${locale}/articles?tag=deleted-tag`,
      );
      expect(invalidResponse.status).toBe(200);
      expect(invalid).toMatch(/标签.*失效|selected tag is no longer available/i);
      expect(invalid).toMatch(/AI 技术文章/);
      expect(invalid).toMatch(/未筛选的写作文章/);
    }
  });

  test("窄屏触摸可提交文章搜索、切换标签并清除筛选", async ({ publicSite, newContext }) => {
    test.setTimeout(90_000);
    const articleId = "mobile-search-article";
    const tagId = "mobile-search-tag";
    const tagName = "MobileDiagnosticsOption".repeat(4);

    await publicSite.prisma.article.create({
      data: {
        id: articleId,
        slug: articleId,
        title: "窄屏检索实操",
        excerpt: "用于验证文章搜索。",
        bodyLanguage: "zh",
        body: "正文含连续词组查找。[可见参考](https://example.test/hidden-target)\n\n```\nSCROLL_CASE_TOKEN\n```",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-11-13T00:00:00.000Z"),
        tags: { create: { id: tagId, name: tagName } },
      },
    });

    const context = await newContext({
      viewport: { width: 320, height: 568 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const form = page.getByRole("search");
    const search = form.getByRole("searchbox");
    const filters = page.locator(".articles-index__filters");
    const title = page.locator(".article-list-card__title:visible").filter({ hasText: /^窄屏检索实操$/ });

    async function submit(query: string) {
      await search.tap();
      await search.fill(query);
      await form.getByRole("button").tap();
      await page.waitForURL((url) => url.searchParams.get("q") === query);
    }

    try {
      // 直接写入的测试数据需要重启服务以清除服务端缓存。
      await publicSite.restartServer({ authenticated: false });
      await page.goto("/zh/articles");
      const tagFilter = filters.getByRole("link", { name: tagName });
      const dimensions = await tagFilter.evaluate((element) => ({
        tagRight: element.getBoundingClientRect().right,
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: document.documentElement.clientWidth,
      }));
      expect(
        dimensions.tagRight <= dimensions.viewportWidth && dimensions.pageWidth <= dimensions.viewportWidth,
        `标签名称应在窄屏内完整可读。${JSON.stringify(dimensions)}`,
      ).toBe(true);

      await submit("词组查找");
      await title.waitFor();
      await filters.getByRole("link", { name: "AI", exact: true }).tap();
      await page.getByText("没有找到匹配的文章。", { exact: false }).waitFor();
      expect(await search.inputValue()).toBe("词组查找");

      await tagFilter.tap();
      await title.waitFor();
      expect(new URL(page.url()).searchParams.get("tag")).toBe(tagId);

      await submit("scroll_case_token");
      await title.waitFor();
      expect(new URL(page.url()).searchParams.get("tag")).toBe(tagId);

      await switchLocale(page, "en", { tap: true });
      expect(await search.inputValue()).toBe("scroll_case_token");
      expect(new URL(page.url()).searchParams.get("tag")).toBe(tagId);

      await submit("可见参考");
      await title.tap();
      await page.locator(".article-reading__tags").getByRole("link", { name: tagName }).tap();
      await page.waitForURL((url) => url.pathname === "/en/articles" && url.search === `?tag=${tagId}`);
      expect(await search.inputValue()).toBe("");

      await title.tap();
      await page.locator(".article-reading__tags").getByRole("link", { name: tagName }).tap();
      await page.waitForURL((url) => url.pathname === "/en/articles" && url.search === `?tag=${tagId}`);
      await title.waitFor();
      expect(await page.evaluate(() => scrollY), "从文章标签进入应重新浏览该主题的首批结果").toBe(0);

      await page.goto(`/zh/articles?q=${encodeURIComponent("词组查找")}&tag=deleted-tag&limit=12`);
      await page.getByText("所选标签已失效，已保留当前关键词继续搜索。", { exact: false }).waitFor();
      await title.waitFor();
      expect(await search.inputValue()).toBe("词组查找");
      await form.getByRole("link", { name: "清除筛选" }).tap();
      await page.waitForURL((url) => url.pathname === "/zh/articles" && !url.search);
      expect(await search.inputValue()).toBe("");
    } finally {
      await context.close();
      await publicSite.prisma.article.delete({ where: { id: articleId } });
      await publicSite.prisma.tag.delete({ where: { id: tagId } });
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test(
    "访客可搜索文章，切换界面语言后保留筛选并打开详情",
    { tag: ["@smoke"] },
    async ({ newContext }) => {
      test.setTimeout(45_000);
      const context = await newContext({ reducedMotion: "reduce" });
      const page = await context.newPage();

      await page.goto("/zh/articles?tag=http-tag-ai");
      await page.getByRole("searchbox", { name: "搜索文章" }).fill("AI 实践");
      await page.getByRole("button", { name: "搜索", exact: true }).click();

      const filteredArticles = (url: URL, locale: "zh" | "en") =>
        url.pathname === `/${locale}/articles` &&
        url.searchParams.get("tag") === "http-tag-ai" &&
        url.searchParams.get("q") === "AI 实践";

      await page.waitForURL((url) => filteredArticles(url, "zh"));
      await page.getByRole("button", { name: "EN", exact: true }).click();
      await page.waitForURL((url) => filteredArticles(url, "en"));
      await page.getByRole("article").getByText("AI 技术文章", { exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/en/articles/http-article-ai");
      await page.getByRole("heading", { name: "AI 实践", exact: true }).waitFor();
    },
  );

  test("文章列表按发布时间和 ID 排序，并可手动增量加载", async ({ newContext }) => {
    const context = await newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();

    await page.goto("/zh/articles", { waitUntil: "networkidle" });
    const cards = page.locator(".articles-index__grid > li:visible");
    await cards.first().waitFor({ state: "visible" });
    expect(await cards.count()).toBe(5);
    expect(await page.locator(".articles-index__featured .article-list-card__title:visible").innerText()).toBe(
      "AI 技术文章",
    );
    expect(await page.locator(".article-list-card__title:visible").allTextContents()).toEqual([
      "AI 技术文章",
      "未筛选的写作文章",
      "较新的文章",
      "同日文章 B",
      "同日文章 A",
      "较早文章 A",
    ]);

    await page.getByRole("link", { name: "加载更多文章" }).click();
    await page.waitForFunction(
      () => [...document.querySelectorAll(".articles-index__grid > li")].filter((card) => card.checkVisibility()).length === 7,
    );
    expect((await page.locator(".article-list-card__title:visible").allTextContents()).slice(-2)).toEqual([
      "较早文章 B",
      "较早文章 C",
    ]);
    expect(await page.getByRole("link", { name: "加载更多文章" }).count()).toBe(0);
  });

  test("滚动到文章列表末尾时自动加载下一批", async ({ newContext }) => {
    const context = await newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();

    await page.goto("/zh/articles", { waitUntil: "networkidle" });
    const cards = page.locator(".articles-index__grid > li:visible");
    await cards.first().waitFor({ state: "visible" });
    expect(await cards.count()).toBe(5);

    await page.evaluate(() => {
      [...document.querySelectorAll(".articles-index__grid")]
        .find((grid) => grid.checkVisibility())
        ?.scrollIntoView({ block: "end" });
    });
    await page.waitForFunction(
      () => [...document.querySelectorAll(".articles-index__grid > li")].filter((card) => card.checkVisibility()).length === 7,
      null,
      { timeout: 8_000 },
    );
    expect(await cards.count()).toBe(7);
  });

  test("文章详情可读长文并从筛选结果恢复浏览状态", async ({ publicSite, newContext }) => {
    test.setTimeout(120_000);
    const articleId = "http-article-old-c";
    const longArticleId = `http-article-long-${randomUUID()}`;
    const tagId = "http-tag-ai";
    const articleIds = [
      "http-article-ai",
      "http-article-writing",
      "http-article-new",
      "http-article-tie-a",
      "http-article-tie-b",
      "http-article-old-a",
      "http-article-old-b",
      articleId,
    ];
    const originalTags = await publicSite.prisma.article.findMany({
      where: { id: { in: articleIds } },
      select: { id: true, tags: { select: { id: true } } },
    });
    const longTitle = "窄屏上也需要完整换行的文章标题".repeat(3);
    const longBody = [
      "## 第一部分",
      "",
      "### 嵌套章节",
      "",
      "## 第二部分",
      "",
      "- 第一项",
      "- 第二项",
      "",
      "| 名称 | 状态 |",
      "| --- | --- |",
      `| ${"wide-table-cell".repeat(20)} | 完成 |`,
      "",
      "```ts",
      `const longLine = "${"mobile-reading ".repeat(24)}";`,
      "```",
    ].join("\n");

    const context = await newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();

    async function readSearchStyles(targetPage: typeof page) {
      const result = await targetPage.waitForFunction(() => {
        const form = [...document.querySelectorAll("main.articles-index .articles-index__search")].find((element) =>
          element.checkVisibility(),
        );
        const input = form?.querySelector("input");
        const submit = form?.querySelector("button");
        if (!form || !input || !submit) return false;
        const formStyle = getComputedStyle(form);
        if (!formStyle.flexWrap) return false;
        const inputStyle = getComputedStyle(input);
        const submitStyle = getComputedStyle(submit);
        return {
          formFlexWrap: formStyle.flexWrap,
          formBorderBottomWidth: formStyle.borderBottomWidth,
          inputBorderRadius: inputStyle.borderRadius,
          inputBorderWidth: inputStyle.borderWidth,
          submitBackground: submitStyle.backgroundColor,
          submitWidth: submitStyle.width,
        };
      });
      const styles = await result.jsonValue();
      await result.dispose();
      if (!styles) {
        throw new Error("未能读取文章搜索栏样式");
      }
      return styles;
    }

    await publicSite.prisma.article.create({
      data: {
        id: longArticleId,
        slug: longArticleId,
        title: longTitle,
        excerpt: "窄屏长文阅读验收。",
        bodyLanguage: "zh",
        body: longBody,
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-11-14T00:00:00.000Z"),
      },
    });
    for (const article of originalTags) {
      if (!article.tags.some((tag) => tag.id === tagId)) {
        await publicSite.prisma.article.update({
          where: { id: article.id },
          data: { tags: { connect: { id: tagId } } },
        });
      }
    }

    try {
      await page.goto(`/zh/articles?q=${encodeURIComponent("文章")}&tag=${tagId}`);
      await page.waitForFunction(
        () => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 6,
      );
      const initialSearchStyles = await readSearchStyles(page);
      expect(initialSearchStyles.formFlexWrap).toBe("nowrap");
      expect(initialSearchStyles.inputBorderRadius).toBe("0px");
      expect(initialSearchStyles.submitBackground).toBe("rgba(0, 0, 0, 0)");

      await page.getByRole("link", { name: "加载更多文章" }).click();
      await page.waitForURL((url) => url.searchParams.get("limit") === "12");
      await page.waitForFunction(
        () => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8,
      );

      const articleLink = page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ });
      await page.waitForFunction(() => {
        const link = [...document.querySelectorAll(".article-list-card__title")].find(
          (element) => element.checkVisibility() && element.textContent?.trim() === "较早文章 C",
        );
        if (!link) return false;
        link.scrollIntoView({ behavior: "instant", block: "center" });
        return scrollY > 0;
      });
      expect(await page.evaluate(() => scrollY), "应从已滚动的文章列表进入").toBeGreaterThan(0);

      await page.evaluate(() => {
        (window as Window & { __firstReadingPosition?: number | null }).__firstReadingPosition = null;
        const measure = () => {
          if (document.querySelector(".content-reading__hero")?.checkVisibility()) {
            (window as Window & { __firstReadingPosition?: number | null }).__firstReadingPosition = scrollY;
          } else {
            requestAnimationFrame(measure);
          }
        };
        requestAnimationFrame(measure);
      });
      await articleLink.press("Enter");
      await page.waitForURL((url) => url.pathname.endsWith(`/articles/${articleId}`));
      await page.waitForFunction(
        () => (window as Window & { __firstReadingPosition?: number | null }).__firstReadingPosition !== null,
      );
      expect(
        await page.evaluate(() => (window as Window & { __firstReadingPosition?: number | null }).__firstReadingPosition),
      ).toBe(0);

      const returnHref = await page.locator(".content-reading__back").getAttribute("href");
      const returnUrl = new URL(returnHref ?? "", publicSite.origin);
      expect(returnUrl.pathname).toBe("/zh/articles");
      expect(returnUrl.searchParams.get("q")).toBe("文章");
      expect(returnUrl.searchParams.get("tag")).toBe(tagId);
      expect(returnUrl.searchParams.get("limit")).toBe("12");
      expect(returnUrl.hash).toBe("");

      await switchLocale(page, "en");
      await page.waitForURL((url) => url.pathname === `/en/articles/${articleId}`);
      const englishReturnHref = await page.getByRole("link", { name: "Back to articles", exact: true }).getAttribute("href");
      const englishReturnUrl = new URL(englishReturnHref ?? "", publicSite.origin);
      expect(englishReturnUrl.searchParams.get("q")).toBe("文章");
      expect(englishReturnUrl.searchParams.get("tag")).toBe(tagId);
      expect(englishReturnUrl.searchParams.get("limit")).toBe("12");

      await switchLocale(page, "zh");
      await page.waitForURL((url) => url.pathname === `/zh/articles/${articleId}`);

      await page.goBack();
      await page.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
      expect(new URL(page.url()).searchParams.get("q")).toBe("文章");
      expect(new URL(page.url()).searchParams.get("tag")).toBe(tagId);
      await page.waitForFunction(
        () =>
          document.activeElement?.matches(".article-list-card__title") &&
          document.activeElement.textContent?.trim() === "较早文章 C",
        null,
        { timeout: 5_000 },
      );
      expect(await page.evaluate(() => scrollY), "浏览器返回后应定位到原条目").toBeGreaterThan(0);
      expect(await page.locator(".article-list-card__title:visible").count()).toBe(8);
      expect(await readSearchStyles(page)).toEqual(initialSearchStyles);

      await page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ }).click();
      await page.waitForURL((url) => url.pathname.endsWith(`/articles/${articleId}`));
      await page.getByRole("link", { name: "返回文章列表", exact: true }).press("Enter");
      await page.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
      expect(new URL(page.url()).searchParams.get("q")).toBe("文章");
      expect(new URL(page.url()).searchParams.get("tag")).toBe(tagId);
      await page.waitForFunction(
        () =>
          document.activeElement?.matches(".article-list-card__title") &&
          document.activeElement.textContent?.trim() === "较早文章 C",
        null,
        { timeout: 5_000 },
      );
      expect(await readSearchStyles(page)).toEqual(initialSearchStyles);

      await page.goto(`/en/articles?q=${encodeURIComponent("文章")}&tag=${tagId}&limit=12`);
      await page.waitForFunction(
        () => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8,
      );
      const englishSearchStyles = await readSearchStyles(page);
      expect(englishSearchStyles).toEqual(initialSearchStyles);
      await page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ }).click();
      await page.waitForURL((url) => url.pathname === `/en/articles/${articleId}`);
      await page.getByRole("link", { name: "Back to articles", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/en/articles" && url.searchParams.get("limit") === "12");
      expect(new URL(page.url()).searchParams.get("q")).toBe("文章");
      expect(new URL(page.url()).searchParams.get("tag")).toBe(tagId);
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll(".article-list-card__title")].some((link) => {
            const rect = link.getBoundingClientRect();
            return link.textContent === "较早文章 C" && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight;
          }),
        null,
        { timeout: 5_000 },
      );
      expect(await readSearchStyles(page)).toEqual(englishSearchStyles);

      await page.goto(`/zh/articles/${longArticleId}`);
      await page.locator(".content-reading__contents").waitFor({ state: "visible" });
      expect(await page.locator(".content-reading__contents a").count()).toBe(3);

      const mobileContext = await newContext({
        viewport: { width: 320, height: 568 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      });
      const mobilePage = await mobileContext.newPage();
      try {
        await mobilePage.goto(`/zh/articles?q=${encodeURIComponent("文章")}&tag=${tagId}&limit=12`);
        await mobilePage.waitForFunction(
          () => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8,
        );
        const narrowSearchStyles = await readSearchStyles(mobilePage);
        expect(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const mobileArticleLink = mobilePage
          .locator(".article-list-card__title:visible")
          .filter({ hasText: /^较早文章 C$/ });

        for (const returnSelector of [null, ".content-reading__back", ".content-reading__end a"]) {
          await mobileArticleLink.tap();
          await mobilePage.waitForURL((url) => url.pathname === `/zh/articles/${articleId}`);
          if (returnSelector) await mobilePage.locator(returnSelector).tap();
          else await mobilePage.goBack();
          await mobilePage.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
          expect(new URL(mobilePage.url()).searchParams.get("q")).toBe("文章");
          expect(new URL(mobilePage.url()).searchParams.get("tag")).toBe(tagId);
          await mobilePage.waitForFunction(
            () =>
              [...document.querySelectorAll(".article-list-card__title")].some((link) => {
                const rect = link.getBoundingClientRect();
                return (
                  link.textContent === "较早文章 C" &&
                  rect.height > 0 &&
                  rect.top >= 0 &&
                  rect.bottom <= innerHeight &&
                  document.activeElement !== link
                );
              }),
            null,
            { timeout: 5_000 },
          );
          expect(await mobilePage.locator(".article-list-card__title:visible").count()).toBe(8);
        }
        expect(await readSearchStyles(mobilePage)).toEqual(narrowSearchStyles);
        expect(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

        await mobilePage.goto(`/zh/articles/${longArticleId}`);
        for (const selector of [".content-reading__back", ".content-reading__end a"]) {
          const destinationHref = await mobilePage.locator(selector).getAttribute("href");
          const destination = new URL(destinationHref ?? "", publicSite.origin);
          expect(destination.pathname).toBe("/zh/articles");
          expect(destination.search).toBe("");
        }

        const mobileContents = mobilePage.locator(".content-reading__contents-mobile");
        expect(await mobileContents.isVisible()).toBe(true);
        expect(await mobileContents.getAttribute("open")).toBeNull();
        expect(
          await mobilePage.locator(".content-reading__opening h1").evaluate((element) => {
            const text = document.createRange();
            text.selectNodeContents(element);
            const lines = [...text.getClientRects()];
            return (
              new Set(lines.map((line) => line.top)).size > 1 &&
              lines.every((line) => line.left >= 0 && line.right <= innerWidth)
            );
          }),
          "长标题应完整换行并位于视口内",
        ).toBe(true);

        const body = mobilePage.locator(".article-reading__body");
        const typography = await body.evaluate(async (element) => {
          const heading = element.querySelector("h2");
          const fontLoaded = await document.fonts.load('400 18px "Local Inter"', "Lawson");
          return {
            headingFont: heading ? getComputedStyle(heading).fontFamily : "",
            interLoaded: fontLoaded.length > 0,
            listMarker: getComputedStyle(element.querySelector("ul")!).listStyleType,
            codeFont: getComputedStyle(element.querySelector("pre code")!).fontFamily,
          };
        });
        expect(typography.headingFont).toMatch(/Local Inter/);
        expect(typography.interLoaded).toBe(true);
        expect(typography.listMarker).toBe("disc");
        expect(typography.codeFont).toMatch(/monospace/);

        const wideTable = body.getByRole("table");
        expect(await wideTable.getByRole("columnheader").count()).toBe(2);
        expect(
          await wideTable.evaluate((element) => {
            const wrapper = element.parentElement!;
            return getComputedStyle(wrapper).overflowX === "auto" && wrapper.scrollWidth > wrapper.clientWidth;
          }),
        ).toBe(true);

        const codeBlock = body.locator("pre");
        await codeBlock.waitFor({ state: "visible" });
        const codeMetrics = await codeBlock.evaluate((element) => ({
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          whiteSpace: getComputedStyle(element).whiteSpace,
          overflowX: getComputedStyle(element).overflowX,
          textLength: element.textContent?.length,
        }));
        expect(codeMetrics.scrollWidth, JSON.stringify(codeMetrics)).toBeGreaterThan(codeMetrics.clientWidth);
        expect(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

        await codeBlock.scrollIntoViewIfNeeded();
        await settleScroll(mobilePage);
        const box = (await codeBlock.boundingBox())!;
        const startX = Math.round(box.x + box.width - 24);
        const endX = Math.round(box.x + 24);
        const touchY = Math.round(box.y + box.height / 2);
        const session = await mobileContext.newCDPSession(mobilePage);
        await session.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: startX, y: touchY }],
        });
        const steps = 10;
        for (let step = 1; step <= steps; step += 1) {
          const currentX = Math.round(startX + ((endX - startX) * step) / steps);
          await session.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x: currentX, y: touchY }],
          });
        }
        await session.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await expect
          .poll(() => codeBlock.evaluate((element) => element.scrollLeft), {
            message: "横向触摸应滑动代码块",
            timeout: 5_000,
          })
          .toBeGreaterThan(0);
        // 等待代码块横向惯性滚动（fling）彻底停止，避免下一次 tap 被浏览器消费为“中止滚动”而未展开目录。
        await codeBlock.evaluate(
          (element) =>
            new Promise<void>((resolve) => {
              let previous = element.scrollLeft;
              let stableFrames = 0;
              let frames = 0;
              const check = () => {
                frames += 1;
                const current = element.scrollLeft;
                if (Math.abs(current - previous) < 0.5) {
                  stableFrames += 1;
                } else {
                  stableFrames = 0;
                  previous = current;
                }
                if (stableFrames >= 3 || frames >= 120) {
                  resolve();
                  return;
                }
                requestAnimationFrame(check);
              };
              requestAnimationFrame(check);
            }),
        );
        expect(await mobilePage.evaluate(() => scrollX)).toBe(0);
        await session.detach();

        await mobileContents.locator("summary").scrollIntoViewIfNeeded();
        await settleScroll(mobilePage);
        await mobileContents.locator("summary").tap();
        await expect(mobileContents, "点击移动端文章目录后应展开").toHaveAttribute("open", "");
        const nestedHeading = mobilePage.locator(".article-reading__body h3");
        const headingId = (await nestedHeading.getAttribute("id"))!;
        await mobileContents.getByRole("link", { name: "嵌套章节" }).tap();
        expect(await mobilePage.evaluate(() => decodeURIComponent(location.hash.slice(1)))).toBe(headingId);
        await mobilePage.waitForFunction((id) => {
          const rect = document.getElementById(id)?.getBoundingClientRect();
          return Boolean(rect && rect.top >= 48 && rect.bottom <= innerHeight);
        }, headingId);
      } finally {
        await mobileContext.close();
      }
    } finally {
      await context.close();
      await publicSite.prisma.article.delete({ where: { id: longArticleId } });
      for (const { id, tags } of originalTags) {
        await publicSite.prisma.article.update({
          where: { id },
          data: { tags: { set: tags.map(({ id: tag }) => ({ id: tag })) } },
        });
      }
    }
  });

  test("文章与站内作品目录定位对应标题并保留页脚揭幕", async ({ publicSite, newContext }) => {
    test.setTimeout(60_000);
    const articleId = `http-reading-article-${randomUUID()}`;
    const projectId = `http-reading-project-${randomUUID()}`;
    const paragraph = "这段正文用于验证目录定位时的阅读位置、重复标题和页脚揭幕边界。".repeat(24);
    const body = [
      "## 开始阅读",
      "",
      "> ## 引用标题",
      "",
      "## API",
      "",
      "## API",
      "",
      "## API-1",
      "",
      "阅读[正文参考资料](https://example.com/reading)。",
      "",
      paragraph,
      "## 重复章节",
      "",
      paragraph,
      "### 重复章节",
      "",
      paragraph,
      "## 中间位置",
      "",
      paragraph,
      "## 正文末尾",
      "",
      "最后一段。",
    ].join("\n");

    const context = await newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const cases = [
      { path: `/zh/articles/${articleId}`, toc: ".content-reading__contents" },
      { path: `/zh/projects/${projectId}`, toc: ".content-reading__contents" },
    ];

    await publicSite.prisma.article.create({
      data: {
        id: articleId,
        slug: articleId,
        title: "目录定位文章",
        excerpt: "验证文章目录定位。",
        bodyLanguage: "zh",
        body,
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-11-13T00:00:00.000Z"),
      },
    });
    await publicSite.prisma.project.create({
      data: {
        id: projectId,
        slug: projectId,
        name: "目录定位作品",
        description: "验证站内作品目录定位。",
        type: "实验作品",
        body,
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-11-12T00:00:00.000Z"),
      },
    });

    async function clickHeading(toc: string, id: string) {
      await page.locator(`${toc} a[href="#${encodeURIComponent(id)}"]`).click();
      await page.waitForFunction((headingId) => {
        const heading = document.getElementById(headingId);
        const link = [...document.querySelectorAll<HTMLAnchorElement>(".content-reading__contents a[aria-current='location']")].find(
          (item) => decodeURIComponent(new URL(item.href).hash.slice(1)) === headingId,
        );
        return Boolean(heading?.hasAttribute("data-reading-current") && link);
      }, id);
      await page.waitForFunction((headingId) => {
        const heading = document.getElementById(headingId);
        const rect = heading?.getBoundingClientRect();
        return Boolean(rect && rect.top >= 100 && rect.bottom <= innerHeight - 40);
      }, id);
      await settleScroll(page);
    }

    try {
      const endLinkStyles: Array<[string, string, string, string, boolean]> = [];
      for (const { path, toc } of cases) {
        await page.goto(path);
        await page.locator(toc).waitFor({ state: "visible" });
        await page.locator(".content-reading__body [data-reading-current]").waitFor({ state: "attached" });

        if (path === `/zh/articles/${articleId}`) {
          const bodyLink = page.locator(".article-reading__body .typeset").getByRole("link", { name: "正文参考资料" });
          expect(await bodyLink.evaluate((link) => getComputedStyle(link).textDecorationLine)).toBe("underline");

          await page.getByRole("heading", { name: "开始阅读" }).focus();
          await page.keyboard.press("Tab");
          expect(await bodyLink.evaluate((link) => link.matches(":focus-visible"))).toBe(true);
          expect(await bodyLink.evaluate((link) => getComputedStyle(link).outlineStyle)).toBe("solid");
          expect(await bodyLink.evaluate((link) => getComputedStyle(link).outlineWidth)).toBe("2px");
        }

        endLinkStyles.push(
          await page.locator(".content-reading__end a").evaluate((link) => {
            const style = getComputedStyle(link);
            return [
              style.color,
              style.fontSize,
              style.textDecorationLine,
              style.textUnderlineOffset,
              Boolean(link.querySelector("svg")),
            ];
          }),
        );

        const headingIds = await page
          .locator(".content-reading__body h2, .content-reading__body h3")
          .evaluateAll((headings) => headings.map((heading) => heading.id));
        expect(headingIds).toEqual([
          "开始阅读",
          "引用标题",
          "api",
          "api-1",
          "api-1-1",
          "重复章节",
          "重复章节-1",
          "中间位置",
          "正文末尾",
        ]);
        expect(new Set(headingIds).size, "文章与作品标题 ID 均应唯一").toBe(headingIds.length);
        for (const id of ["引用标题", "api", "api-1", "api-1-1"]) {
          expect(await page.locator(`${toc} a[href="#${encodeURIComponent(id)}"]`).count(), `目录应链接到 ${id}`).toBe(1);
        }

        await clickHeading(toc, "中间位置");
        const middleTop = await page.locator("#中间位置").evaluate((heading) => heading.getBoundingClientRect().top);
        expect(Math.abs(middleTop - 112), `有空间的章节应对齐阅读位置，top=${middleTop}`).toBeLessThanOrEqual(2);
        const position = await page.evaluate(() => scrollY);
        await page.locator(`${toc} a[href="#${encodeURIComponent("中间位置")}"]`).click();
        expect(Math.abs((await page.evaluate(() => scrollY)) - position), "已在阅读视口内的标题应保持位置").toBeLessThanOrEqual(
          2,
        );

        await clickHeading(toc, "开始阅读");
        await clickHeading(toc, "重复章节-1");
        expect(await page.locator("#重复章节-1").evaluate((heading) => heading.tagName)).toBe("H3");

        const readingLayout = page.locator(".content-reading__layout");
        const readingHeight = await readingLayout.evaluate((layout) => (layout as HTMLElement).offsetHeight);
        await clickHeading(toc, "正文末尾");
        expect(await readingLayout.evaluate((layout) => (layout as HTMLElement).offsetHeight), "目录定位不应增加正文底部留白").toBe(
          readingHeight,
        );
        const footerClearance = await page.locator(".public-content").evaluate((content) => {
          const radius = Number.parseFloat(getComputedStyle(content).getPropertyValue("--footer-reveal-radius"));
          return content.getBoundingClientRect().bottom - innerHeight - radius;
        });
        expect(Math.abs(footerClearance), `末尾定位应停在页脚揭开前，clearance=${footerClearance}`).toBeLessThanOrEqual(2);

        await page.mouse.move(500, 500);
        for (let index = 0; index < 12; index++) {
          const bottom = await page.locator(".public-content").evaluate((content) => content.getBoundingClientRect().bottom);
          if (bottom < 900) break;
          await page.mouse.wheel(0, 80);
          await settleScroll(page);
        }
        const reveal = await page.locator(".public-content").evaluate((content) => ({
          bottom: content.getBoundingClientRect().bottom,
          viewport: innerHeight,
          active: document.querySelector<HTMLAnchorElement>(".content-reading__contents a[aria-current='location']")?.hash ?? "",
        }));
        expect(reveal.bottom, "正文末尾继续滚动后应开始揭开页脚").toBeLessThan(reveal.viewport);
        expect(reveal.bottom, `页脚应逐渐揭开，bottom=${reveal.bottom}`).toBeGreaterThan(reveal.viewport - 120);
        expect(decodeURIComponent(reveal.active.slice(1))).toBe("正文末尾");

        await clickHeading(toc, "正文末尾");
        expect(
          await page.locator(".public-content").evaluate((content) => content.getBoundingClientRect().bottom >= innerHeight),
          "页脚已露出时再次点击目录应回到正文范围",
        ).toBe(true);
      }

      expect(endLinkStyles[0]).toEqual(endLinkStyles[1]);
      expect(endLinkStyles[0][2]).toBe("underline");
      expect(endLinkStyles[0][4]).toBe(true);

      await context.close();

      const mobileContext = await newContext({ viewport: { width: 390, height: 844 } });
      const mobilePage = await mobileContext.newPage();
      await mobilePage.goto(`/zh/articles/${articleId}`);
      const mobileContents = mobilePage.locator(".content-reading__contents-mobile");
      await mobilePage.locator(".content-reading__body [data-reading-current]").waitFor({ state: "attached" });
      expect(await mobileContents.getAttribute("open")).toBeNull();
      await mobileContents.locator("summary").click();
      const keyboardLink = mobileContents.locator(`a[href="#${encodeURIComponent("中间位置")}"]`);
      await keyboardLink.focus();
      await keyboardLink.press("Enter");
      await mobilePage.waitForFunction(() => decodeURIComponent(location.hash.slice(1)) === "中间位置");
      await mobilePage.waitForFunction(() => document.activeElement?.id === "中间位置");
      expect(await keyboardLink.getAttribute("aria-current")).toBe("location");
      expect(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      const mobileLayout = mobilePage.locator(".content-reading__layout");
      const mobileReadingHeight = await mobileLayout.evaluate((layout) => (layout as HTMLElement).offsetHeight);
      await mobileContents.locator(`a[href="#${encodeURIComponent("正文末尾")}"]`).click();
      await mobilePage.waitForFunction(() => {
        const heading = document.getElementById("正文末尾")!;
        const content = heading.closest(".public-content")!;
        const radius = Number.parseFloat(getComputedStyle(content).getPropertyValue("--footer-reveal-radius"));
        return (
          heading.getBoundingClientRect().bottom <= innerHeight &&
          Math.abs(content.getBoundingClientRect().bottom - innerHeight - radius) <= 2
        );
      });
      expect(await mobileLayout.evaluate((layout) => (layout as HTMLElement).offsetHeight)).toBe(mobileReadingHeight);
      await mobilePage.goBack();
      await mobilePage.waitForURL(/%E4%B8%AD%E9%97%B4%E4%BD%8D%E7%BD%AE$/);
      await mobilePage.goForward();
      await mobilePage.waitForURL(/%E6%AD%A3%E6%96%87%E6%9C%AB%E5%B0%BE$/);
      await mobileContext.close();

      const reducedContext = await newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
      const reducedPage = await reducedContext.newPage();
      await reducedPage.addInitScript(() => {
        const scrollTo = window.scrollTo.bind(window);
        const state = window as Window & { __scrollBehaviors?: string[] };
        state.__scrollBehaviors = [];
        window.scrollTo = ((...args: unknown[]) => {
          const first = args[0];
          const behavior =
            typeof first === "object" && first !== null && "behavior" in first
              ? String((first as ScrollToOptions).behavior ?? "auto")
              : "auto";
          state.__scrollBehaviors?.push(behavior);
          (scrollTo as (...params: unknown[]) => void)(...args);
        }) as typeof window.scrollTo;
      });
      await reducedPage.goto(`/zh/articles/${articleId}`);
      const reducedToc = reducedPage.locator(".content-reading__contents");
      await reducedToc.waitFor({ state: "visible" });
      await reducedPage.locator(".content-reading__body [data-reading-current]").waitFor({ state: "attached" });
      const previousCalls = await reducedPage.evaluate(
        () => (window as Window & { __scrollBehaviors?: string[] }).__scrollBehaviors?.length ?? 0,
      );
      await reducedToc.locator(`a[href="#${encodeURIComponent("正文末尾")}"]`).click();
      await reducedPage.waitForFunction(() => decodeURIComponent(location.hash.slice(1)) === "正文末尾");
      const motionState = await reducedPage.evaluate((calls) => ({
        behavior: (window as Window & { __scrollBehaviors?: string[] }).__scrollBehaviors?.slice(calls).at(-1),
        footerPosition: getComputedStyle(document.querySelector(".public-footer")!).position,
      }), previousCalls);
      expect(motionState.behavior).toBe("instant");
      expect(motionState.footerPosition).toBe("static");
      await reducedContext.close();
    } finally {
      await publicSite.prisma.article.deleteMany({ where: { id: articleId } });
      await publicSite.prisma.project.deleteMany({ where: { id: projectId } });
    }
  });

  test("文章撤下后从阅读页返回列表页顶部", async ({ publicSite, newContext }) => {
    test.setTimeout(60_000);
    const articleId = "http-article-old-c";
    const owner = await publicSite.createSessionCookie({
      name: "文章返回验收站长",
      idPrefix: "article-return-owner",
    });

    await publicSite.restartServer({ authenticated: true });
    const context = await newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const original = await publicSite.prisma.article.findUnique({ where: { id: articleId } });
    expect(original).toBeTruthy();

    async function submitArticle(intent: "withdraw" | "publish") {
      const { response: editorResponse, html: editor } = await publicSite.fetchHtml(`/admin/articles/${articleId}`, {
        headers: { cookie: owner.cookieHeader },
      });
      expect(editorResponse.status).toBe(200);
      const form = extractHiddenFormFields(editor, (candidate) => candidate.includes(`value="${intent}"`));
      const response = await submitFormAction(
        publicSite.origin,
        `/admin/articles/${articleId}`,
        form,
        {
          intent,
          title: original!.title,
          excerpt: original!.excerpt,
          bodyLanguage: original!.bodyLanguage ?? "zh",
          body: original!.body,
          slug: original!.slug ?? articleId,
          tagIds: "",
        },
        owner.cookieHeader,
      );
      await response.arrayBuffer();
      expect(response.status, `文章${intent}失败：${response.status}`).toBeLessThan(400);
    }

    try {
      await page.goto(`/zh/articles?q=${encodeURIComponent("文章")}`);
      await page.waitForFunction(
        () => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 6,
      );
      await page.getByRole("link", { name: "加载更多文章" }).click();
      await page.waitForURL((url) => url.searchParams.get("limit") === "12");
      await page.waitForFunction(
        () => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8,
      );
      await page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ }).click();
      await page.waitForURL((url) => url.pathname.endsWith(`/articles/${articleId}`));

      await submitArticle("withdraw");
      await page.goBack();
      await page.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
      await page.waitForFunction(
        () => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 7,
      );
      expect(await page.getByRole("link", { name: "较早文章 C" }).count()).toBe(0);
      await page.waitForFunction(() => scrollY === 0);
      expect(await page.evaluate(() => scrollY), "文章撤下后也应返回列表页顶部").toBe(0);
    } finally {
      await context.close();
      const article = await publicSite.prisma.article.findUnique({ where: { id: articleId } });
      if (article?.status === "WITHDRAWN") await submitArticle("publish");
      await owner.cleanup();
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test("文章读取失败后可重试并恢复列表", async ({ publicSite, newContext }) => {
    test.setTimeout(90_000);
    const context = await newContext();
    const page = await context.newPage();

    try {
      await page.goto("/zh/articles");
      publicSite.stopPostgres();
      await page.goto(`/zh/articles?q=${randomUUID()}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "重试" }).waitFor({ timeout: 30_000 });

      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(viewport);
        await page.waitForFunction((width) => document.documentElement.clientWidth === width, viewport.width);
        await page.waitForFunction(
          () => {
            const section = document.querySelector(".articles-index__section");
            return Boolean(section && Number.parseFloat(getComputedStyle(section).minHeight) > 300);
          },
          null,
          { timeout: 10_000 },
        );
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const layout = await page.locator(".public-content").evaluate((element) => ({
          bottom: element.getBoundingClientRect().bottom,
          heroHeight: document.querySelector(".articles-index__hero")?.getBoundingClientRect().height,
          sectionMinHeight: getComputedStyle(document.querySelector(".articles-index__section")!).minHeight,
          viewportHeight: innerHeight,
        }));
        expect(layout.bottom, `失败状态的页脚应在首屏之外：${JSON.stringify(layout)}`).toBeGreaterThanOrEqual(
          viewport.height - 1,
        );
      }

      publicSite.startPostgres();
      await page.getByRole("button", { name: "重试" }).click();
      await page.getByText("没有找到匹配的文章。").waitFor({ timeout: 30_000 });
    } finally {
      publicSite.startPostgres();
      await context.close();
    }
  });

  test("空文章列表的双语入口与短页脚位置", async ({ publicSite, newContext }) => {
    test.setTimeout(60_000);
    const published = await publicSite.prisma.article.findMany({
      where: { status: "PUBLISHED" },
      select: { id: true },
    });

    try {
      await publicSite.prisma.article.updateMany({
        where: { status: "PUBLISHED" },
        data: { status: "WITHDRAWN" },
      });
      await publicSite.restartServer({ authenticated: false });

      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        const context = await newContext({ viewport, reducedMotion: "reduce" });
        const page = await context.newPage();
        try {
          for (const [locale, label, empty] of [
            ["zh", "全部文章", "文章正在整理中，稍后再来看看。"],
            ["en", "All articles", "Articles are being prepared. Please check back soon."],
          ] as const) {
            await page.goto(`/${locale}/articles`);
            await page.getByText(empty).waitFor();
            const bottom = await page.locator(".public-content").evaluate((element) => element.getBoundingClientRect().bottom);
            expect(bottom, `页脚应在首屏之外：${locale} ${viewport.width} ${bottom}`).toBeGreaterThanOrEqual(
              viewport.height - 1,
            );
            await page.getByRole("link", { name: label, exact: true }).first().click();
            expect(new URL(page.url()).hash).toBe("#articles-index-title");
            expect(await page.locator("#articles-index-title").isVisible()).toBe(true);
            const position = await page.locator(".public-content").evaluate((content) => ({
              bottom: content.getBoundingClientRect().bottom,
              height: innerHeight,
              target: document.querySelector("#articles-index-title")!.getBoundingClientRect().top,
            }));
            expect(position.bottom, `跳转后不应露出页脚：${JSON.stringify(position)}`).toBeGreaterThanOrEqual(
              position.height - 1,
            );
          }
        } finally {
          await context.close();
        }
      }

      const missingResponse = await publicSite.fetchPath("/zh/articles/no-such-article-82");
      expect(missingResponse.status).toBe(404);
    } finally {
      await publicSite.prisma.article.updateMany({
        where: { id: { in: published.map(({ id }) => id) } },
        data: { status: "PUBLISHED" },
      });
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test("文章加载时显示列表骨架并在数据返回后显示结果", async ({ publicSite, newContext }) => {
    test.setTimeout(60_000);
    const id = `skeleton-${randomUUID()}`;
    const context = await newContext();
    const page = await context.newPage();

    try {
      await publicSite.prisma.article.create({
        data: {
          id,
          slug: id,
          title: id,
          excerpt: "骨架屏测试文章",
          bodyLanguage: "zh",
          body: "骨架屏测试正文",
          status: "PUBLISHED",
          firstPublishedAt: new Date(),
        },
      });
      await publicSite.restartServer({ authenticated: false });
      await page.goto("/zh/articles");
      publicSite.pausePostgres();
      await page.goto(`/zh/articles?q=${id}`, { waitUntil: "commit" });
      await page.getByRole("main", { name: "正在加载文章" }).waitFor({ timeout: 15_000 });
      expect(await page.locator(".articles-index__skeleton-card").first().isVisible()).toBe(true);
      publicSite.unpausePostgres();
      await page.getByRole("link", { name: id }).first().waitFor({ timeout: 20_000 });
      await page.goto(`/zh/articles?q=${randomUUID()}`);
      await page.locator(".articles-index__empty:visible").filter({ hasText: "没有找到匹配的文章。" }).first().waitFor();
      expect(await page.getByRole("link", { name: "清除筛选" }).first().isVisible()).toBe(true);
    } finally {
      try {
        publicSite.unpausePostgres();
      } catch {
        // 已恢复运行则忽略。
      }
      await context.close();
      await publicSite.prisma.article.deleteMany({ where: { id } });
    }
  });
});
