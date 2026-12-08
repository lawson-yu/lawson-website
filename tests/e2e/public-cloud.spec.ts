import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/public-site.ts";
import {
  disableWebgl,
  observeWebglEvents,
  preserveCanvasPixels,
  readCanvasPixels,
  webglDiagnostics,
} from "./helpers/webgl.ts";

declare global {
  interface Window {
    webglAttempts?: number;
    precisionQueries?: number;
    renderErrorAttempts?: number;
    floatExtensionQueries?: number;
    __loseContext?: WEBGL_lose_context | null;
  }
}

type CharacterStage = "loading" | "rendered" | "static-fallback";

async function waitForCharacterStage(
  page: Page,
  stage: CharacterStage,
  options: { requireCanvas?: boolean; forbidCanvas?: boolean; timeout?: number } = {},
): Promise<void> {
  const { requireCanvas = false, forbidCanvas = false, timeout = 15_000 } = options;
  await page.waitForFunction(
    ({ expectedStage, needCanvas, noCanvas }) => {
      const heroCharacter = document.querySelector<HTMLElement>(".home-hero__character");
      if (heroCharacter?.dataset.characterStage !== expectedStage) return false;
      const hasCanvas = Boolean(document.querySelector(".home-character__canvas"));
      if (needCanvas && !hasCanvas) return false;
      if (noCanvas && hasCanvas) return false;
      return true;
    },
    { expectedStage: stage, needCanvas: requireCanvas, noCanvas: forbidCanvas },
    { timeout },
  );
}

test.use({ publicSiteSeed: "cloud" });

test.describe("WebGL 点云加载、动画渲染与弱设备降级 E2E", { tag: ["@cloud"] }, () => {
  test.describe.configure({ mode: "default" });

  test("手机精选文章与过渡文案叠加静态点云时保持可读，首屏完整淡出", async ({
    publicSite,
    newContext,
  }) => {
    test.setTimeout(90_000);
    const suffix = randomUUID().slice(0, 8);
    const articleIds = [1, 2, 3].map((rank) => `home-cloud-readability-${rank}-${suffix}`);
    const context = await newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    await disableWebgl(context);

    await publicSite.prisma.article.createMany({
      data: articleIds.map((id, index) => ({
        id,
        slug: id,
        title: `手机精选文章可读性测试 ${index + 1}`,
        excerpt: "检查静态点云背景上的精选文字和首屏淡出。",
        bodyLanguage: "zh",
        body: "## 可读性\n\n点云背景不应遮挡文章摘要。",
        status: "PUBLISHED",
        featuredRank: index + 1,
        firstPublishedAt: new Date(Date.now() - index * 86_400_000),
      })),
    });
    await publicSite.restartServer({ authenticated: false });

    try {
      const page = await context.newPage();
      await page.goto("/zh");
      await page.locator('[data-character-stage="static-fallback"]').waitFor({ timeout: 20_000 });
      await page.locator("#featured-articles .article-showcase__link").first().waitFor({ state: "visible" });
      const anchor = await page.evaluate(() => {
        const section = document.querySelector("#featured-articles");
        if (!section) throw new Error("未找到精选文章区块");
        return section.getBoundingClientRect().top + window.scrollY + 0.8 * window.innerHeight;
      });
      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), anchor);
      await page.waitForFunction(() => {
        const image = document.querySelector<HTMLImageElement>('.home-stage-stills [data-stage-still="featured"] img');
        return Boolean(image?.complete && image.naturalWidth > 0);
      });
      await page.waitForFunction(
        () => document.querySelector<HTMLElement>(".home-stage-stills")?.dataset.still === "featured",
        null,
        { timeout: 10_000 },
      );
      await page.waitForFunction(
        () => {
          const character = document.querySelector(".home-hero__character");
          return character ? Number(getComputedStyle(character).opacity) === 0 : false;
        },
        null,
        { timeout: 10_000 },
      );

      const state = await page.evaluate(() => {
        const link = document.querySelector("#featured-articles .article-showcase__link");
        const description = document.querySelector("#featured-articles .article-showcase__description");
        const character = document.querySelector(".home-hero__character");
        const heroContent = document.querySelector(".hero__content");
        const title = document.querySelector<HTMLElement>(".hero__title");
        const stills = document.querySelector<HTMLElement>(".home-stage-stills");
        return {
          visualViewportHeight: window.visualViewport?.height ?? 0,
          innerHeight: window.innerHeight,
          articleShadow: link ? getComputedStyle(link).textShadow : "",
          excerptShadow: description ? getComputedStyle(description).textShadow : "",
          characterOpacity: character ? getComputedStyle(character).opacity : "",
          heroOpacity: heroContent ? getComputedStyle(heroContent).opacity : "",
          wordmark: title?.innerText.replace(/\s/g, "") ?? "",
          still: stills?.dataset.still ?? "",
        };
      });
      expect(state.articleShadow, JSON.stringify(state)).toMatch(/18px.*32px/);
      expect(state.excerptShadow, JSON.stringify(state)).toMatch(/18px.*32px/);
      expect(state.characterOpacity, JSON.stringify(state)).toBe("0");
      expect(state.heroOpacity, JSON.stringify(state)).toBe("0");
      expect(state.wordmark).toBe("LAWSON");
      expect(state.still).toBe("featured");
      expect(state.visualViewportHeight, JSON.stringify(state)).toBeGreaterThan(0);

      const transition = await page.evaluate(() => {
        const copy = document.querySelector(".particle-transition__copy");
        return copy ? getComputedStyle(copy).textShadow : "";
      });
      expect(transition).toMatch(/18px.*32px/);
    } finally {
      await context.close();
      await publicSite.stopServer();
      await publicSite.prisma.article.deleteMany({ where: { id: { in: articleIds } } });
      await publicSite.startServer({ authenticated: false });
    }
  });

  test("首页无 WebGL 或减少动态时保留星空与人物，列表和详情仍有静态点云", async ({
    newContext,
  }) => {
    test.setTimeout(90_000);
    for (const reducedMotion of ["no-preference", "reduce"] as const) {
      const viewport = reducedMotion === "reduce" ? { width: 390, height: 844 } : { width: 1280, height: 900 };
      const context = await newContext({ viewport, reducedMotion });
      try {
        const page = await context.newPage();
        if (reducedMotion === "no-preference") {
          await disableWebgl(page);
        }
        await page.goto("/zh");
        await page.waitForFunction(
          (motion) => {
            const stills = document.querySelector<HTMLElement>(".home-stage-stills");
            return (
              Boolean(stills?.style.getPropertyValue("--still-end-opacity")) &&
              (motion === "reduce" || document.documentElement.classList.contains("lenis"))
            );
          },
          reducedMotion,
          { timeout: 15_000 },
        );
        await page.locator('[data-character-stage="static-fallback"]').waitFor({ timeout: 15_000 });
        for (const [section, still] of [
          ["transition", "stars"],
          ["process", "process"],
          ["services", "services"],
          ["transition", "stars"],
        ] as const) {
          await page.locator(`[data-screen="${section}"]:visible`).evaluate((element) => {
            window.scrollTo({ top: element.getBoundingClientRect().top + window.scrollY, behavior: "instant" });
          });
          await page.waitForFunction(
            (stage) => {
              const layer = document.querySelector(`.home-stage-stills[data-still="${stage}"]`);
              const picture = layer?.querySelector(`[data-stage-still="${stage}"]`);
              const image = picture?.querySelector("img");
              return Boolean(
                layer &&
                  picture &&
                  image?.complete &&
                  image.naturalWidth > 0 &&
                  getComputedStyle(picture).opacity === "1" &&
                  layer.checkVisibility(),
              );
            },
            still,
            { timeout: 10_000 },
          );
        }

        for (const path of ["articles", "articles/http-article-new", "projects", "projects/http-internal"] as const) {
          const response = await page.goto(`/zh/${path}`);
          expect(response?.status(), path).toBe(200);
          const renderedFallback = await page.waitForFunction(
            () => {
              const element = [...document.querySelectorAll("main .public-cloud__fallback")].find((node) =>
                node.checkVisibility(),
              );
              if (!element) return false;
              const { opacity, backgroundImage } = getComputedStyle(element);
              return opacity && backgroundImage ? { opacity, backgroundImage } : false;
            },
            null,
            { timeout: 15_000 },
          );
          const fallback = await renderedFallback.jsonValue();
          await renderedFallback.dispose();
          expect(fallback).not.toBe(false);
          if (fallback) {
            expect(fallback.opacity, path).toBe("1");
            expect(fallback.backgroundImage, path).toMatch(/public-cloud-(?:detail-)?(?:desktop|mobile)\.webp/);
          }
        }
      } finally {
        await context.close();
      }
    }
  });

  test("首页跨页回访后人物降级与星空阶段保持可见", async ({ publicSite, newContext }) => {
    test.setTimeout(240_000);
    const context = await newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 0.25 });
    const page = await context.newPage();
    const articleId = `home-return-${randomUUID()}`;
    let phase = "首次渲染";
    let lastWebglDiagnostics = "尚未采集";
    let failed = false;

    const captureWebglDiagnostics = async () => {
      try {
        const current = await Promise.race([webglDiagnostics(page), delay(1_000, null, { ref: false })]);
        if (current) lastWebglDiagnostics = JSON.stringify(current);
      } catch {
        // 浏览器已关闭时仍可输出上一次采集的状态。
      }
    };
    const diagnostic = () => `阶段：${phase}；URL：${page.url()}；WebGL（最近采集）：${lastWebglDiagnostics}`;

    try {
      await preserveCanvasPixels(page);
      await observeWebglEvents(page);
      await publicSite.prisma.article.create({
        data: {
          id: articleId,
          slug: articleId,
          title: "首页回访复现文章",
          excerpt: "测试真实站内链接回到首页。",
          bodyLanguage: "zh",
          body: "## 回访\n\n测试正文。",
          status: "PUBLISHED",
          featuredRank: 1,
          firstPublishedAt: new Date(),
        },
      });
      await publicSite.restartServer({ authenticated: false });

      await page.goto("/zh");
      await waitForCharacterStage(page, "rendered", { timeout: 30_000 });
      await captureWebglDiagnostics();

      phase = "文章返回";
      await page.locator("#featured-articles .article-showcase__link").first().click();
      await page.waitForURL(/\/zh\/articles\//);
      await page.getByRole("link", { name: "首页", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/zh");
      await waitForCharacterStage(page, "rendered", { timeout: 30_000 });
      await captureWebglDiagnostics();

      const returned = await page.evaluate(() => {
        const stage = [...document.querySelectorAll(".home-hero__character")].find((element) =>
          element.checkVisibility(),
        );
        const image = stage?.querySelector("img");
        const canvas = stage?.querySelector("canvas");
        const transition = document.querySelector(".home-particle-transition__copy");
        return {
          opacity: stage ? getComputedStyle(stage).opacity : "missing",
          imageOpacity: image ? getComputedStyle(image).opacity : "missing",
          imageLoaded: Boolean(image?.complete && image.naturalWidth),
          canvasPresent: Boolean(canvas),
          contextLost: canvas?.getContext("webgl2")?.isContextLost() ?? null,
          transitionOpacity: transition ? getComputedStyle(transition).opacity : "missing",
        };
      });
      expect(Number(returned.opacity), `回访后人物层应可见：${JSON.stringify(returned)}`).toBeGreaterThan(0);
      expect(
        returned.canvasPresent || (returned.imageLoaded && Number(returned.imageOpacity) > 0),
        `回访后人物应有可见图像：${JSON.stringify(returned)}`,
      ).toBe(true);

      const transitionSection = page.locator(".home-particle-transition:visible");
      await transitionSection.evaluate((section) =>
        window.scrollTo(0, section.getBoundingClientRect().top + window.scrollY),
      );
      // 跨过实际的 8 秒首帧保护，检查已绘制的画布是否被误卸载。
      await delay(8_300);
      const returnedCharacter = page.locator(".home-hero__character:visible");
      expect(
        await returnedCharacter.getAttribute("data-character-stage"),
        JSON.stringify(await webglDiagnostics(page)),
      ).toBe("rendered");

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForFunction(() => window.scrollY === 0);
      const returnedCanvas = returnedCharacter.locator("canvas:visible");
      await page.waitForFunction(() => {
        const character = document.querySelector(".home-hero__character");
        return character ? Number(getComputedStyle(character).opacity) > 0 : false;
      });
      const returnedPixels = await readCanvasPixels(returnedCanvas);
      expect(
        returnedPixels.some((channel, index) => index % 4 !== 3 && channel > 24),
        "反向滚动回首屏后点云应有非黑像素",
      ).toBe(true);

      phase = "语言切换";
      await page.getByRole("button", { name: "EN", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/en");
      await page.getByRole("button", { name: "中", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/zh");
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll<HTMLElement>(".home-hero__character")].some(
            (element) => element.checkVisibility() && element.dataset.characterStage === "rendered",
          ),
        null,
        { timeout: 30_000 },
      );
      await captureWebglDiagnostics();

      await page.evaluate(() => {
        const transition = document.querySelector(".home-particle-transition");
        if (transition) window.scrollTo(0, transition.getBoundingClientRect().top + window.scrollY + 0.2 * innerHeight);
      });
      await page.waitForTimeout(800);
      const canvas = page.locator(".home-character__canvas canvas:visible").first();
      let litPixels = 0;
      for (let attempt = 0; attempt < 20 && litPixels === 0; attempt += 1) {
        const pixels = await readCanvasPixels(canvas);
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index] + pixels[index + 1] + pixels[index + 2] > 24) litPixels += 1;
        }
        if (litPixels === 0) await delay(100);
      }
      expect(litPixels, `回访后星空人物画布应有非黑像素：${litPixels}`).toBeGreaterThan(0);
      const transitionOpacity = await page
        .locator(".particle-transition__copy:visible")
        .evaluate((element) => getComputedStyle(element).opacity);
      expect(Number(transitionOpacity), `星空扩散阶段文案应可见：${transitionOpacity}`).toBeGreaterThan(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(400);

      phase = "上下文恢复";
      await page.evaluate(() => {
        const visibleCanvas = [...document.querySelectorAll<HTMLCanvasElement>(".home-character__canvas canvas")].find(
          (element) => element.checkVisibility(),
        );
        window.__loseContext = visibleCanvas?.getContext("webgl2")?.getExtension("WEBGL_lose_context") ?? null;
        window.__loseContext?.loseContext();
      });
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll<HTMLElement>(".home-hero__character")].some(
            (element) => element.checkVisibility() && element.dataset.characterStage === "static-fallback",
          ),
        null,
        { timeout: 15_000 },
      );
      const fallback = await page.locator(".home-hero__character:visible").evaluate((element) => {
        const img = element.querySelector("img");
        return {
          opacity: getComputedStyle(element).opacity,
          imageOpacity: img ? getComputedStyle(img).opacity : "0",
          imageLoaded: Boolean(img?.naturalWidth),
        };
      });
      expect(
        Number(fallback.opacity) > 0 && Number(fallback.imageOpacity) > 0 && fallback.imageLoaded,
        `WebGL 丢失后静态人物必须可见：${JSON.stringify(fallback)}`,
      ).toBe(true);
      expect(await page.locator(".home-character__canvas canvas:visible").count()).toBe(1);

      await page.evaluate(() => window.__loseContext?.restoreContext());
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll<HTMLElement>(".home-hero__character")].some(
            (element) => element.checkVisibility() && element.dataset.characterStage === "rendered",
          ),
        null,
        { timeout: 30_000 },
      );
      const restoredPixels = await readCanvasPixels(page.locator(".home-character__canvas canvas:visible").first());
      expect(
        restoredPixels.some((channel, index) => index % 4 !== 3 && channel > 24),
        "恢复后画布应有非黑像素",
      ).toBe(true);
    } catch (error) {
      failed = true;
      await captureWebglDiagnostics();
      console.error(`首页回访用例失败：${diagnostic()}`);
      throw error;
    } finally {
      phase = "清理";
      try {
        await context.close();
        await publicSite.stopServer();
        await publicSite.prisma.article.deleteMany({ where: { id: articleId } });
        // 直接删除测试数据后，重启服务以清除首页精选缓存。
        await publicSite.startServer({ authenticated: false });
      } catch (error) {
        console.error(`首页回访用例清理失败：${diagnostic()}`, error);
        if (!failed) throw error;
      }
    }
  });

  test("角色首帧前保留静态图与首页入口，首帧渲染后再显示点云", async ({ newContext }) => {
    test.setTimeout(60_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    let continueAsset: (() => void) | undefined;
    const browserErrors: string[] = [];
    page.on("pageerror", (error) => browserErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") browserErrors.push(message.text());
    });

    await page.route("**/models/custom/person.bin", async (route) => {
      await new Promise<void>((resolve) => {
        continueAsset = resolve;
      });
      await route.continue().catch(() => {});
    });

    try {
      const requested = page.waitForRequest((request) => request.url().endsWith("/models/custom/person.bin"), {
        timeout: 15_000,
      });
      await page.goto("/zh");
      await waitForCharacterStage(page, "loading", { timeout: 15_000 });
      try {
        await requested;
      } catch (error) {
        const stage = await page.locator(".home-hero__character").getAttribute("data-character-stage");
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${message}\n阶段：${stage}\n浏览器错误：\n${browserErrors.join("\n")}`);
      }
      expect(await page.locator(".home-hero__character img").isVisible()).toBe(true);
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);

      continueAsset?.();
      try {
        await waitForCharacterStage(page, "rendered", { timeout: 15_000 });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${message}\n浏览器错误：\n${browserErrors.join("\n")}`);
      }
      expect(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity)).toBe(
        "0",
      );
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
    } finally {
      continueAsset?.();
      await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
      await context.close();
    }
  });

  test("减少动态效果时跳过点云，设置变化时恢复静态图并按偏好重启", async ({ newContext }) => {
    test.setTimeout(90_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    let pointRequests = 0;
    await page.route("**/models/custom/person.bin", (route) => {
      pointRequests += 1;
      return route.continue();
    });
    await observeWebglEvents(page);

    try {
      await page.goto("/zh");
      await waitForCharacterStage(page, "static-fallback", { forbidCanvas: true, timeout: 15_000 });
      expect(await page.locator(".home-hero__character").getAttribute("data-character-stage")).toBe("static-fallback");
      expect(await page.locator(".home-character__canvas").count()).toBe(0);
      expect(pointRequests).toBe(0);
      expect(await page.locator(".home-hero__character img").isVisible()).toBe(true);
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);

      await page.emulateMedia({ reducedMotion: "no-preference" });
      await waitForCharacterStage(page, "rendered", { timeout: 15_000 });
      expect(pointRequests).toBeGreaterThan(0);

      await page.emulateMedia({ reducedMotion: "reduce" });
      try {
        await waitForCharacterStage(page, "static-fallback", { timeout: 15_000 });
      } catch (error) {
        const diagnostics = await webglDiagnostics(page);
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${message}\n切回减少动态效果后的浏览器状态：${JSON.stringify(diagnostics)}`);
      }
      expect(await page.locator(".home-character__canvas").count()).toBe(0);
      expect(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity)).toBe(
        "1",
      );
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
    } finally {
      await context.close();
    }
  });

  test("手机启用减少动态效果时使用手机静态图且首屏入口可见", { tag: ["@smoke"] }, async ({ newContext }) => {
    test.setTimeout(45_000);
    const context = await newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    try {
      await page.goto("/zh");
      await page.waitForFunction(() => {
        const image = document.querySelector<HTMLImageElement>(".home-hero__character img");
        return Boolean(image?.complete && image.currentSrc);
      });
      const source = await page.locator(".home-hero__character img").evaluate((image: HTMLImageElement) => image.currentSrc);
      expect(new URL(source).pathname).toBe("/images/character/static-mobile.webp");
      expect(await page.locator(".home-hero__character img").isVisible()).toBe(true);
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
      await page.locator(".home-hero__secondary").waitFor({ state: "visible", timeout: 5_000 });
      expect(await page.locator(".home-hero__secondary").isVisible()).toBe(true);
      expect(await page.locator(".home-character__canvas").count()).toBe(0);
    } finally {
      await context.close();
    }
  });

  test("点云资源失败时可重试，刷新后仍能重新请求", async ({ newContext }) => {
    test.setTimeout(90_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    let pointRequests = 0;
    await observeWebglEvents(page);
    await page.route("**/models/custom/person.bin", (route) => {
      pointRequests += 1;
      if (pointRequests === 1) return route.fulfill({ status: 500, body: "unavailable" });
      return route.continue();
    });

    try {
      const failedRequest = page.waitForRequest((request) => request.url().endsWith("/models/custom/person.bin"), {
        timeout: 15_000,
      });
      await page.goto("/zh");
      await failedRequest;
      await waitForCharacterStage(page, "static-fallback", { forbidCanvas: true, timeout: 10_000 });
      expect(pointRequests).toBe(1);
      expect(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity)).toBe(
        "1",
      );
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);

      const retryButton = page.getByRole("button", { name: "重试 3D" });
      await retryButton.focus();
      expect(await retryButton.evaluate((button) => getComputedStyle(button).position)).toBe("fixed");
      expect(await retryButton.evaluate((button) => getComputedStyle(button).outlineStyle)).toBe("solid");
      await retryButton.click();
      try {
        await waitForCharacterStage(page, "rendered", { timeout: 30_000 });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${message}\n请求次数：${pointRequests}\nWebGL 诊断：${JSON.stringify(await webglDiagnostics(page))}`);
      }
      expect(pointRequests).toBe(2);
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
      await page.reload();
      await waitForCharacterStage(page, "rendered", { timeout: 30_000 });
      expect(pointRequests).toBe(3);
    } finally {
      await context.close();
    }
  });

  test("八秒后仍保持静态图，资源到达后无需刷新即可绘制", async ({ newContext }) => {
    test.setTimeout(90_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    let pointRequests = 0;
    let releaseFirstRequest: (() => void) | undefined;
    let firstRequestFinished!: () => void;
    const firstRequestDone = new Promise<void>((resolve) => {
      firstRequestFinished = resolve;
    });
    const browserErrors: string[] = [];
    page.on("pageerror", (error) => browserErrors.push(error.message));
    await observeWebglEvents(page);
    await page.route("**/models/custom/person.bin", async (route) => {
      pointRequests += 1;
      if (pointRequests === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstRequest = resolve;
        });
        try {
          await route.continue().catch(() => {});
        } finally {
          firstRequestFinished();
        }
        return;
      }
      return route.continue();
    });

    try {
      const requested = page.waitForRequest((request) => request.url().endsWith("/models/custom/person.bin"), {
        timeout: 15_000,
      });
      await page.goto("/zh");
      await requested;
      try {
        await page.waitForTimeout(8_500);
        await waitForCharacterStage(page, "loading", { requireCanvas: true, timeout: 2_000 });
      } catch (error) {
        const details = await page.evaluate(() => ({
          stage: document.querySelector(".home-hero__character")?.getAttribute("data-character-stage"),
          canvas: document.querySelectorAll(".home-character__canvas").length,
          visibility: document.visibilityState,
        }));
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${message}\n${JSON.stringify(details)}`);
      }
      expect(pointRequests).toBe(1);
      expect(await page.locator(".home-hero__character").getAttribute("data-character-slow")).toBe("true");
      expect(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity)).toBe(
        "1",
      );
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);

      releaseFirstRequest?.();
      await firstRequestDone;
      try {
        await waitForCharacterStage(page, "rendered", { timeout: 30_000 });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          `${message}\n请求次数：${pointRequests}\n浏览器错误：${JSON.stringify(browserErrors)}\nWebGL 诊断：${JSON.stringify(await webglDiagnostics(page))}`,
        );
      }
      expect(pointRequests).toBe(1);
    } finally {
      releaseFirstRequest?.();
      await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
      await context.close();
    }
  });

  test("超过最终等待预算后显示重试并停止加载", async ({ newContext }) => {
    test.setTimeout(65_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    let release: (() => void) | undefined;
    await page.route("**/models/custom/person.bin", async (route) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.abort().catch(() => {});
    });

    try {
      await page.goto("/en");
      await page.getByRole("button", { name: "Retry 3D" }).waitFor({ state: "visible", timeout: 40_000 });
      expect(await page.locator(".home-hero__character").getAttribute("data-character-stage")).toBe("static-fallback");
      expect(await page.locator(".home-character__canvas").count()).toBe(0);
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
    } finally {
      release?.();
      await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
      await context.close();
    }
  });

  test("浏览器不支持 WebGL 时保留静态角色图和首页入口", async ({ newContext }) => {
    test.setTimeout(45_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(window, "webglAttempts", { value: 0, writable: true });
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...args: unknown[]
      ) {
        if (type === "webgl2" || type === "webgl" || type === "experimental-webgl") {
          window.webglAttempts = (window.webglAttempts ?? 0) + 1;
          return null;
        }
        return (original as (this: HTMLCanvasElement, contextId: string, ...rest: unknown[]) => unknown).apply(
          this,
          [type, ...args],
        );
      } as typeof HTMLCanvasElement.prototype.getContext;
    });

    try {
      await page.goto("/zh");
      await page.waitForFunction(() => (window.webglAttempts ?? 0) > 0, null, { timeout: 5_000 });
      await waitForCharacterStage(page, "static-fallback", { forbidCanvas: true, timeout: 5_000 });
      expect(await page.locator(".home-hero__character img").isVisible()).toBe(true);
      expect(await page.locator(".hero__title").evaluate((title) => getComputedStyle(title).maskImage)).toMatch(
        /radial-gradient/,
      );
      await page.locator(".home-hero__primary:visible").waitFor({ state: "visible" });
    } finally {
      await context.close();
    }
  });

  test("WebGL 着色器精度查询返回空值时安静回退并可重试", async ({ newContext }) => {
    test.setTimeout(30_000);
    const context = await newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.precisionQueries = 0;
      WebGL2RenderingContext.prototype.getShaderPrecisionFormat = function () {
        window.precisionQueries = (window.precisionQueries ?? 0) + 1;
        return null;
      };
    });

    try {
      await page.goto("/en");
      const retry = page.getByRole("button", { name: "Retry 3D" });
      await retry.waitFor();
      expect(await page.locator(".home-hero__character").getAttribute("data-character-stage")).toBe("static-fallback");
      expect(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity)).toBe(
        "1",
      );
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
      const queries = await page.evaluate(() => window.precisionQueries ?? 0);
      expect(queries).toBeGreaterThan(0);

      const content = page.locator(".hero__content");
      const initialTop = await content.evaluate((element) => element.getBoundingClientRect().top);
      await page.evaluate(() => window.scrollTo(0, window.innerHeight * 0.45));
      await page.waitForFunction(() => {
        const heroContent = document.querySelector(".hero__content");
        return window.scrollY > 0 && heroContent ? Number(getComputedStyle(heroContent).opacity) < 0.8 : false;
      });
      expect(Math.abs((await content.evaluate((element) => element.getBoundingClientRect().top)) - initialTop)).toBeLessThan(
        2,
      );
      await page.evaluate(() => window.scrollTo(0, window.innerHeight));
      await content.waitFor({ state: "hidden" });
      await page.evaluate(() => window.scrollTo(0, 0));
      await content.waitFor({ state: "visible" });
      await retry.click();
      await page.waitForFunction((previous) => (window.precisionQueries ?? 0) > previous, queries);
      await retry.waitFor();
      expect(errors.filter((message) => /WebGLRenderer|getShaderPrecisionFormat|precision/i.test(message))).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("WebGL 画布无法合成时保留静态人物和首页入口", async ({ newContext }) => {
    test.setTimeout(30_000);
    const context = await newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const original = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (
        this: CanvasRenderingContext2D,
        source: CanvasImageSource,
        ...args: unknown[]
      ) {
        if (source instanceof HTMLCanvasElement && source.closest(".home-character__canvas")) return;
        return (original as (this: CanvasRenderingContext2D, ...rest: unknown[]) => void).apply(this, [source, ...args]);
      } as typeof CanvasRenderingContext2D.prototype.drawImage;
    });

    try {
      await page.goto("/en");
      await page.getByRole("button", { name: "Retry 3D" }).waitFor({ timeout: 10_000 });
      expect(await page.locator(".home-hero__character").getAttribute("data-character-stage")).toBe("static-fallback");
      expect(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity)).toBe(
        "1",
      );
      expect(await page.locator(".home-character__canvas").count()).toBe(0);
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
    } finally {
      await context.close();
    }
  });

  test("实际绘制出现错误时立即回到静态角色图", async ({ newContext }) => {
    test.setTimeout(45_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(window, "renderErrorAttempts", { value: 0, writable: true });
      const prototype = WebGL2RenderingContext.prototype;
      const original = prototype.drawElementsInstanced;
      prototype.drawElementsInstanced = function (
        this: WebGL2RenderingContext,
        mode: number,
        count: number,
        type: number,
        offset: number,
        instanceCount: number,
      ) {
        if ((window.renderErrorAttempts ?? 0) === 0) {
          window.renderErrorAttempts = 1;
          throw new Error("simulated drawing failure");
        }
        return original.call(this, mode, count, type, offset, instanceCount);
      };
    });

    try {
      await page.goto("/zh");
      await page.waitForFunction(() => (window.renderErrorAttempts ?? 0) > 0, null, { timeout: 15_000 });
      await waitForCharacterStage(page, "static-fallback", { forbidCanvas: true, timeout: 5_000 });
      expect(await page.locator(".home-hero__character img").isVisible()).toBe(true);
      expect(await page.locator(".home-hero__primary").isVisible()).toBe(true);
    } finally {
      await context.close();
    }
  });

  test("缺少浮点颜色缓冲扩展时仍绘制点云", async ({ newContext }) => {
    test.setTimeout(45_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(window, "floatExtensionQueries", { value: 0, writable: true });
      for (const Constructor of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
        if (!Constructor) continue;
        const original = Constructor.prototype.getExtension as (
          this: WebGLRenderingContextBase,
          name: string,
        ) => unknown;
        Constructor.prototype.getExtension = function (
          this: WebGLRenderingContextBase,
          name: string,
        ) {
          if (name === "EXT_color_buffer_float") {
            window.floatExtensionQueries = (window.floatExtensionQueries ?? 0) + 1;
            return null;
          }
          return original.call(this, name);
        } as typeof Constructor.prototype.getExtension;
      }
    });

    try {
      await page.goto("/zh");
      await waitForCharacterStage(page, "rendered", { timeout: 15_000 });
      expect(await page.evaluate(() => window.floatExtensionQueries ?? 0)).toBeGreaterThan(0);
      expect(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity)).toBe(
        "0",
      );
    } finally {
      await context.close();
    }
  });

  test("弱设备降到 DPR 1，缺失设备指标不会判为弱设备", async ({ newContext }) => {
    test.setTimeout(60_000);
    for (const metrics of [
      { hardwareConcurrency: 4, deviceMemory: 8, weak: true },
      { hardwareConcurrency: 8, deviceMemory: 4, weak: true },
      { hardwareConcurrency: undefined, deviceMemory: undefined, weak: false },
    ]) {
      const context = await newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      await page.addInitScript((device) => {
        Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, value: device.hardwareConcurrency });
        Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: device.deviceMemory });
      }, metrics);

      try {
        await page.goto("/zh");
        await waitForCharacterStage(page, "rendered", { timeout: 15_000 });
        const ratio = await page
          .locator(".home-character__canvas canvas")
          .evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.getBoundingClientRect().width);
        if (metrics.weak) {
          expect(Math.abs(ratio - 1), `预期弱设备 DPR 为 1，实际为 ${ratio}`).toBeLessThan(0.02);
        } else {
          const expected = await page.evaluate(() =>
            Math.min(2, matchMedia("(max-width: 767px), (pointer: coarse)").matches ? 1.5 : 2),
          );
          expect(
            Math.abs(ratio - expected),
            `缺失指标按普通设备处理，预期 ${expected}，实际 ${ratio}`,
          ).toBeLessThan(0.02);
        }
      } finally {
        await context.close();
      }
    }
  });
});

