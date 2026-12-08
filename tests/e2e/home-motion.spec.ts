import { expect, test } from "./fixtures/public-site.ts";
import { countChangedPixels, disableWebgl, preserveCanvasPixels, readCanvasPixels } from "./helpers/webgl.ts";

test.describe("首页滚动淡出、胶囊视频转场与桌面角色姿态", () => {
  test.describe.configure({ mode: "default" });

  test("首页文案和入口随滚动淡出，手机页面仍可正常滚动", async ({ publicSite, newContext }) => {
    test.setTimeout(120_000);
    await publicSite.prisma.siteSetting.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        heroIntroduction: "为真实任务构建清晰、可靠的产品。",
        heroIntroductionEn: "Build clear, reliable software for real tasks.",
        contactUrl: "mailto:hello@example.test",
      },
      update: {
        heroIntroduction: "为真实任务构建清晰、可靠的产品。",
        heroIntroductionEn: "Build clear, reliable software for real tasks.",
        contactUrl: "mailto:hello@example.test",
      },
    });
    await publicSite.restartServer({ authenticated: false });

    const desktop = await newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const desktopPage = await desktop.newPage();
      await desktopPage.goto("/zh");
      await desktopPage.waitForFunction(() => document.documentElement.classList.contains("lenis"), null, {
        timeout: 30_000,
      });
      await desktopPage.waitForFunction(
        () => document.querySelector(".home-hero__character")?.getAttribute("data-character-stage") === "rendered",
        null,
        { timeout: 30_000 },
      );

      const desktopHeading = await desktopPage.getByRole("heading", { name: "软件也有手感。" }).boundingBox();
      const desktopSlogan = await desktopPage.locator(".hero__left").boundingBox();
      const desktopAction = await desktopPage.locator(".proto-cta").boundingBox();
      expect(desktopHeading).toBeTruthy();
      expect(desktopSlogan).toBeTruthy();
      expect(desktopAction).toBeTruthy();
      expect(desktopHeading!.x).toBeGreaterThan(640);
      expect(Math.abs(desktopSlogan!.x - desktopAction!.x)).toBeLessThan(2);
      expect(desktopSlogan!.y + desktopSlogan!.height).toBeLessThan(desktopAction!.y);

      await desktopPage.evaluate(() => window.scrollTo({ top: innerHeight * 0.75, behavior: "instant" }));
      await expect
        .poll(
          () => desktopPage.locator(".proto-cta").evaluate((element) => Number(getComputedStyle(element).opacity)),
          { timeout: 20_000 },
        )
        .toBeLessThan(0.5);
      const heroRightOpacity = await desktopPage
        .locator(".hero__right")
        .evaluate((element) => Number(getComputedStyle(element).opacity));
      expect(heroRightOpacity).toBeLessThan(0.5);
    } finally {
      await desktop.close();
    }

    // 释放桌面点云上下文并等移动端首帧就绪后再发触摸手势，避免软渲染争抢吞掉滚动。
    const mobile = await newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    try {
      const mobilePage = await mobile.newPage();
      await mobilePage.goto("/zh");
      await mobilePage.waitForFunction(
        () => document.querySelector(".home-hero__character")?.getAttribute("data-character-stage") === "rendered",
        null,
        { timeout: 30_000 },
      );

      const mobileIntroduction = await mobilePage.locator(".hero__description:visible").boundingBox();
      const mobileAction = await mobilePage.locator(".proto-cta").boundingBox();
      const mobileSlogan = await mobilePage.locator(".hero__left").boundingBox();
      expect(mobileIntroduction).toBeTruthy();
      expect(mobileAction).toBeTruthy();
      expect(mobileSlogan).toBeTruthy();
      expect(mobileIntroduction!.y + mobileIntroduction!.height).toBeLessThanOrEqual(mobileAction!.y);
      expect(mobileAction!.y + mobileAction!.height).toBeLessThanOrEqual(mobileSlogan!.y);

      const touch = await mobile.newCDPSession(mobilePage);
      await mobilePage.evaluate(() => {
        const counts = { touchstart: 0, touchmove: 0, touchend: 0 };
        (window as unknown as { __touchEventCounts: typeof counts }).__touchEventCounts = counts;
        for (const name of Object.keys(counts) as Array<keyof typeof counts>) {
          window.addEventListener(
            name,
            () => {
              counts[name] += 1;
            },
            { passive: true },
          );
        }
      });

      const touchPoints = (y: number) => [{ id: 1, x: 24, y, radiusX: 1, radiusY: 1, force: 1 }];
      // 注入真实 touchStart/touchMove/touchEnd，并由浏览器默认行为滚动页面。
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touchPoints(760) });
      for (const y of [680, 600, 520, 440]) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touchPoints(y) });
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

      await mobilePage.waitForFunction(
        () => (window as unknown as { __touchEventCounts: { touchend: number } }).__touchEventCounts.touchend > 0,
        null,
        { timeout: 15_000 },
      );
      const touchEvents = await mobilePage.evaluate(
        () =>
          (window as unknown as { __touchEventCounts: { touchstart: number; touchmove: number; touchend: number } })
            .__touchEventCounts,
      );
      expect(touchEvents.touchstart, "触摸滚动应分发 touchstart").toBeGreaterThan(0);
      expect(touchEvents.touchmove, "触摸滚动应分发 touchmove").toBeGreaterThan(0);
      expect(touchEvents.touchend, "触摸滚动应分发 touchend").toBeGreaterThan(0);

      await mobilePage.waitForFunction(() => scrollY >= 150, null, { timeout: 15_000 });
      await mobilePage.waitForFunction(() => Number(getComputedStyle(document.querySelector(".proto-cta")!).opacity) < 1);
      expect(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await mobilePage.evaluate(() => scrollY > 0)).toBe(true);
      await touch.detach();
    } finally {
      await mobile.close();
      await publicSite.prisma.siteSetting.deleteMany({ where: { id: 1 } });
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test("最后一篇精选文章与胶囊视频之间可双向滚动一次完成过渡", async ({ publicSite, newContext }) => {
    test.setTimeout(120_000);
    const articleIds = ["http-article-ai", "http-article-writing"];
    const previousRanks = await publicSite.prisma.article.findMany({
      where: { id: { in: articleIds } },
      select: { id: true, featuredRank: true },
    });
    const context = await newContext({ viewport: { width: 1280, height: 800 } });

    try {
      for (const [index, id] of articleIds.entries()) {
        await publicSite.prisma.article.update({ where: { id }, data: { featuredRank: index + 2 } });
      }
      await publicSite.restartServer({ authenticated: false });

      const page = await context.newPage();
      // 隔离滚轮时序，避免测试环境中的 WebGL 软件渲染推迟输入。
      await disableWebgl(page);
      await page.goto("/zh");
      await page.waitForFunction(
        () =>
          document.documentElement.classList.contains("lenis") &&
          document.querySelector(".particle-transition")?.getAttribute("data-media-ready") === "true" &&
          document.querySelectorAll(".article-showcase__item").length >= 2,
      );

      const articleStart = await page.evaluate(() => {
        const articles = document.querySelector(".article-showcase")!;
        const top = articles.getBoundingClientRect().top + scrollY + 0.8 * innerHeight;
        window.scrollTo({ top, behavior: "instant" });
        return top;
      });
      await page.waitForFunction(
        (top) => Math.abs(scrollY - top) <= 1 && !document.documentElement.classList.contains("lenis-scrolling"),
        articleStart,
      );

      await page.mouse.move(400, 400);
      let previousPosition = articleStart;
      for (let index = 0; index < 5; index += 1) {
        await page.mouse.wheel(0, 8);
        await expect
          .poll(() => page.evaluate(() => scrollY), {
            message: `慢滚时页面应连续向下移动（第 ${index + 1} 步，起点 ${previousPosition}）`,
            timeout: 5_000,
          })
          .toBeGreaterThanOrEqual(previousPosition + 2);
        previousPosition = await page.evaluate(() => scrollY);
      }

      await page.mouse.wheel(0, 220);
      await page.waitForFunction(
        (top) => Math.abs(scrollY - top) <= 2 && !document.documentElement.classList.contains("lenis-scrolling"),
        articleStart + 400,
      );

      await page.evaluate(() => {
        const transition = document.querySelector(".particle-transition")!;
        window.scrollTo({
          top: transition.getBoundingClientRect().top + scrollY - 0.5 * innerHeight,
          behavior: "instant",
        });
      });
      await page.waitForFunction(() => {
        const transition = document.querySelector(".particle-transition")!;
        return (
          !document.documentElement.classList.contains("lenis-scrolling") &&
          Math.abs(transition.getBoundingClientRect().top - 0.5 * innerHeight) <= 1
        );
      });

      await page.mouse.move(400, 400);
      await page.mouse.wheel(0, 12);
      await page.waitForFunction(
        () => {
          const transition = document.querySelector(".particle-transition")!;
          const copy = transition.querySelector(".particle-transition__copy")!;
          const media = transition.querySelector<HTMLElement>(".particle-transition__media")!;
          return (
            !document.documentElement.classList.contains("lenis-scrolling") &&
            Math.abs(transition.getBoundingClientRect().top + 0.5 * innerHeight) <= 1 &&
            getComputedStyle(copy).opacity === "1" &&
            getComputedStyle(media).opacity === "1" &&
            !media.dataset.expanded
          );
        },
        null,
        { timeout: 8_000 },
      );

      await page.mouse.wheel(0, -12);
      await page.waitForFunction(
        () => {
          const transition = document.querySelector(".particle-transition")!;
          const articles = document.querySelector(".article-showcase")!;
          const lastArticle = articles.querySelector<HTMLElement>(".article-showcase__item:last-child")!;
          return (
            !document.documentElement.classList.contains("lenis-scrolling") &&
            Math.abs(transition.getBoundingClientRect().top - 0.5 * innerHeight) <= 1 &&
            getComputedStyle(transition.querySelector(".particle-transition__copy")!).opacity === "0" &&
            getComputedStyle(articles.querySelector(".article-showcase__list")!).opacity === "1" &&
            lastArticle.dataset.current === "true"
          );
        },
        null,
        { timeout: 8_000 },
      );
    } finally {
      await context.close();
      for (const { id, featuredRank } of previousRanks) {
        await publicSite.prisma.article.update({ where: { id }, data: { featuredRank } });
      }
      await publicSite.restartServer({ authenticated: false });
    }
  });

  test("首页过渡区胶囊视频在桌面与移动端随滚动铺满全屏并显示左下角文案", async ({ newContext }) => {
    test.setTimeout(120_000);
    const desktop = await newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await desktop.newPage();
      await page.goto("/zh");
      await page.waitForFunction(
        () => document.querySelector(".home-particle-transition")?.getAttribute("data-media-ready") === "true",
        null,
        { timeout: 30_000 },
      );

      expect(await page.locator(".particle-transition__copy p").count()).toBe(0);
      expect(await page.locator(".particle-transition__media a, .particle-transition__media button").count()).toBe(0);

      const metrics = await page.evaluate(() => {
        const section = document.querySelector<HTMLElement>(".home-particle-transition")!;
        const pin = document.querySelector<HTMLElement>(".particle-transition__pin")!;
        const top = section.getBoundingClientRect().top + window.scrollY;
        const travel = section.offsetHeight - pin.offsetHeight;
        return { top, travel };
      });
      expect(metrics.travel, `过渡区应保留足够滚动展开行程：${metrics.travel}`).toBeGreaterThan(400);

      await page.evaluate((top) => window.scrollTo({ top: top + 0.2 * innerHeight, behavior: "instant" }), metrics.top);
      await page.waitForFunction(() => {
        const copy = document.querySelector(".particle-transition__copy")!;
        const media = document.querySelector(".particle-transition__media")!;
        const opacity = Number(getComputedStyle(copy).opacity);
        return opacity > 0 && opacity < 1 && opacity === Number(getComputedStyle(media).opacity);
      });

      await page.evaluate((top) => window.scrollTo({ top: top + 0.5 * innerHeight, behavior: "instant" }), metrics.top);
      const alignment = await page.evaluate(() => {
        const center = (selector: string) => {
          const rect = document.querySelector(selector)!.getBoundingClientRect();
          return rect.top + rect.height / 2;
        };
        return {
          capsule: center(".particle-transition__capsule"),
          lead: center(".particle-transition__lead > span"),
          headline: center("#home-particle-transition-title"),
        };
      });
      expect(Math.abs(alignment.capsule - alignment.lead), JSON.stringify(alignment)).toBeLessThanOrEqual(1);
      expect(Math.abs(alignment.headline - 400), JSON.stringify(alignment)).toBeLessThanOrEqual(1);

      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top);
      await page.waitForFunction(
        () => {
          const capsule = document.querySelector(".particle-transition__capsule")?.getBoundingClientRect();
          const media = document.querySelector(".particle-transition__media")?.getBoundingClientRect();
          return (
            capsule &&
            media &&
            Math.abs(capsule.width - media.width) <= 4 &&
            Math.abs(capsule.height - media.height) <= 4
          );
        },
        null,
        { timeout: 10_000 },
      );

      const initialState = await page.evaluate(() => {
        const video = document.querySelector(".particle-transition__video");
        const sources = Array.from(video?.querySelectorAll("source") ?? []).map((el) => el.getAttribute("src"));
        const headline = document.querySelector("#home-particle-transition-title")!;
        const caption = document.querySelector(".particle-transition__caption")!;
        return {
          sources,
          poster: video?.getAttribute("poster"),
          headlineOpacity: Number(getComputedStyle(headline).opacity),
          captionOpacity: Number(getComputedStyle(caption).opacity),
        };
      });
      expect(initialState.sources).toEqual(["/videos/showreel.av1.mp4", "/videos/showreel.mp4"]);
      expect(initialState.poster).toBe("/videos/showreel-poster.jpg");
      expect(initialState.headlineOpacity).toBeGreaterThan(0.9);
      expect(initialState.captionOpacity).toBe(0);

      await page.evaluate(
        (top) => window.scrollTo({ top, behavior: "instant" }),
        metrics.top + metrics.travel * 0.85,
      );
      await page.waitForFunction(
        () => {
          const media = document.querySelector<HTMLElement>(".particle-transition__media");
          const video = document.querySelector<HTMLVideoElement>(".particle-transition__video");
          const caption = document.querySelector(".particle-transition__caption");
          const rect = media?.getBoundingClientRect();
          return (
            media?.dataset.expanded === "true" &&
            rect &&
            rect.width >= 1278 &&
            rect.height >= 798 &&
            video &&
            video.readyState >= 2 &&
            !video.paused &&
            video.videoWidth === 1920 &&
            caption &&
            Number(getComputedStyle(caption).opacity) > 0.95
          );
        },
        null,
        { timeout: 25_000 },
      );

      const expandedState = await page.evaluate(() => {
        const media = document.querySelector(".particle-transition__media")!;
        const video = document.querySelector<HTMLVideoElement>(".particle-transition__video");
        const headline = document.querySelector("#home-particle-transition-title")!;
        const caption = document.querySelector(".particle-transition__caption")!;
        const captionRect = caption.getBoundingClientRect();
        return {
          currentSrc: video?.currentSrc ?? "",
          borderRadius: getComputedStyle(media).borderRadius,
          headlineOpacity: Number(getComputedStyle(headline).opacity),
          captionText: caption.textContent,
          captionX: captionRect.x,
          captionY: captionRect.y,
        };
      });
      expect(expandedState.currentSrc).toMatch(/\/videos\/showreel(\.av1)?\.mp4$/);
      expect(expandedState.borderRadius).toBe("0px");
      expect(expandedState.headlineOpacity).toBe(0);
      expect(expandedState.captionText).toBe("用设计理清体验，用代码完成落地。");
      expect(expandedState.captionX).toBeLessThan(120);
      expect(expandedState.captionY).toBeGreaterThan(560);

      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top);
      await page.waitForFunction(
        () => !document.querySelector<HTMLElement>(".particle-transition__media")?.dataset.expanded,
        null,
        { timeout: 10_000 },
      );

      const capsuleButton = page.getByRole("button", { name: "展开观看展示视频" });
      await capsuleButton.focus();
      const focusStyle = await capsuleButton.evaluate((button) => getComputedStyle(button.parentElement!).outlineStyle);
      expect(focusStyle).toBe("solid");
      await capsuleButton.press("Enter");
      await page.waitForFunction(
        () => {
          const media = document.querySelector(".particle-transition__media");
          const caption = document.querySelector(".particle-transition__caption");
          const rect = media?.getBoundingClientRect();
          return rect && rect.width >= 1278 && caption && Number(getComputedStyle(caption).opacity) > 0.95;
        },
        null,
        { timeout: 15_000 },
      );

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(() => {
        const video = document.querySelector<HTMLVideoElement>(".particle-transition__video");
        return (
          video?.controls &&
          video.paused &&
          !document.querySelector<HTMLElement>(".particle-transition__media")?.dataset.expanded
        );
      });
    } finally {
      await desktop.close();
    }

    const mobile = await newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    try {
      const page = await mobile.newPage();
      await page.goto("/zh");
      await page.waitForFunction(
        () => document.querySelector(".home-particle-transition")?.getAttribute("data-media-ready") === "true",
        null,
        { timeout: 30_000 },
      );
      const metrics = await page.evaluate(() => {
        const section = document.querySelector<HTMLElement>(".home-particle-transition")!;
        const pin = document.querySelector<HTMLElement>(".particle-transition__pin")!;
        return {
          top: section.getBoundingClientRect().top + window.scrollY,
          travel: section.offsetHeight - pin.offsetHeight,
        };
      });
      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top);
      await page.waitForFunction(
        () => {
          const capsule = document.querySelector(".particle-transition__capsule")?.getBoundingClientRect();
          const media = document.querySelector(".particle-transition__media")?.getBoundingClientRect();
          return capsule && media && Math.abs(capsule.width - media.width) <= 4;
        },
        null,
        { timeout: 10_000 },
      );

      await page.evaluate(
        (top) => window.scrollTo({ top, behavior: "instant" }),
        metrics.top + metrics.travel * 0.85,
      );
      await page.waitForFunction(
        () => {
          const media = document.querySelector(".particle-transition__media");
          const caption = document.querySelector(".particle-transition__caption");
          const rect = media?.getBoundingClientRect();
          return (
            rect &&
            rect.width >= 388 &&
            rect.height >= 842 &&
            getComputedStyle(media!).borderRadius === "0px" &&
            caption &&
            Number(getComputedStyle(caption).opacity) > 0.95
          );
        },
        null,
        { timeout: 10_000 },
      );
    } finally {
      await mobile.close();
    }

    const reduced = await newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    try {
      const page = await reduced.newPage();
      await page.goto("/zh");
      await page.waitForFunction(
        () => document.querySelector(".home-particle-transition")?.getAttribute("data-media-ready") === "true",
        null,
        { timeout: 30_000 },
      );
      const reducedState = await page.evaluate(() => {
        const headline = document.querySelector("#home-particle-transition-title")?.getBoundingClientRect();
        const media = document.querySelector(".particle-transition__media")?.getBoundingClientRect();
        const video = document.querySelector(".particle-transition__video");
        const caption = document.querySelector(".particle-transition__caption")!;
        return {
          controls: video?.hasAttribute("controls"),
          captionOpacity: Number(getComputedStyle(caption).opacity),
          belowHeadline: Boolean(headline && media && media.y > headline.y),
        };
      });
      expect(reducedState.controls).toBe(true);
      expect(reducedState.captionOpacity).toBe(1);
      expect(reducedState.belowHeadline).toBe(true);
    } finally {
      await reduced.close();
    }
  });

  // CI 无 GPU 软渲染单帧与三次截图耗时较长，预留足够超时避免级联污染后续用例。
  test("桌面角色随指针移动并在指针离开后回到自然姿态", async ({ newContext }) => {
    test.setTimeout(90_000);
    // SwiftShader 下以 1/8 DPR 检查点云，像素差按 64 倍映射回原阈值；有 GPU 加速后恢复 DPR 1。
    const context = await newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.125 });
    const page = await context.newPage();

    try {
      await preserveCanvasPixels(page);
      await page.goto("/zh");
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.getAttribute("data-character-stage") === "rendered",
        null,
        { timeout: 15_000 },
      );
      const canvas = page.locator(".home-character__canvas canvas");
      await canvas.waitFor({ state: "attached", timeout: 15_000 });
      await page.waitForTimeout(800);
      const natural = await readCanvasPixels(canvas);

      await page.mouse.move(850, 220);
      await page.waitForTimeout(350);
      const following = await readCanvasPixels(canvas);
      expect(following.equals(natural), "指针移动应改变角色绘制结果").toBe(false);

      await page.mouse.move(0, 0);
      await page.waitForTimeout(1_200);
      const returned = await readCanvasPixels(canvas);
      expect(returned.equals(following), "指针离开后角色应开始回到自然姿态").toBe(false);
    } finally {
      await context.close();
    }
  });

  test("桌面角色只在进入流程区后切换对应阶段姿态", async ({ newContext }) => {
    test.setTimeout(180_000);
    const context = await newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.125 });
    const page = await context.newPage();

    try {
      await preserveCanvasPixels(page);
      await page.goto("/zh");
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.getAttribute("data-character-stage") === "rendered",
        null,
        { timeout: 15_000 },
      );
      await page.locator(".home-process").waitFor({ state: "attached", timeout: 15_000 });
      await page.mouse.move(0, 0);
      await page.waitForTimeout(1_000);
      const processTop = await page
        .locator(".home-process")
        .evaluate((element) => element.getBoundingClientRect().top + scrollY);
      const canvas = page.locator(".home-character__canvas canvas");
      await canvas.waitFor({ state: "attached", timeout: 15_000 });
      await page.evaluate(() => {
        document.querySelector(".home-process")?.removeAttribute("data-home-motion");
        window.dispatchEvent(new Event("scroll"));
      });
      // 软渲染下 bloom + 弹簧从 mouse.move(0, 0) 稳定需要额外帧，先等画布静止再测流程区边界。
      let heroPose = await readCanvasPixels(canvas);
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await page.waitForTimeout(500);
        const settled = await readCanvasPixels(canvas);
        if (countChangedPixels(heroPose, settled) < 4_000) {
          heroPose = settled;
          break;
        }
        heroPose = settled;
      }

      await page.evaluate(() => {
        document.querySelector(".home-process")?.setAttribute("data-home-motion", "process");
        window.dispatchEvent(new Event("scroll"));
      });
      await page.waitForTimeout(1_000);
      const beforeProcess = await readCanvasPixels(canvas);
      const earlyMovement = countChangedPixels(heroPose, beforeProcess);
      expect(
        earlyMovement,
        `流程区尚未进入视口时姿态不应切换，像素变化 ${earlyMovement} (top=${processTop})`,
      ).toBeLessThan(10_000);

      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), processTop + 300);
      await page.waitForTimeout(1_000);
      const inProcess = await readCanvasPixels(canvas);
      const stageMovement = countChangedPixels(heroPose, inProcess);
      expect(stageMovement, `进入流程区后角色应切换到该阶段姿态，像素变化 ${stageMovement}`).toBeGreaterThan(10_000);
    } finally {
      await context.close();
    }
  });
});
