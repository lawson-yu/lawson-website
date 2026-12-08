import type { Browser, Locator, Page } from "@playwright/test";

export type Locale = "zh" | "en";

/**
 * 构造带界面语言前缀的公开站路径。
 */
export function localePath(locale: Locale, path = ""): string {
  if (!path || path === "/") return `/${locale}`;
  return `/${locale}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * 通过顶栏语言切换按钮切换界面语言，并等待路径与文档 lang 属性更新。
 */
export async function switchLocale(
  page: Page,
  targetLocale: Locale,
  options: { tap?: boolean } = {},
): Promise<void> {
  const buttonName = targetLocale === "en" ? "EN" : "中";
  const button = page.getByRole("button", { name: buttonName, exact: true });
  if (options.tap) {
    await button.tap();
  } else {
    await button.click();
  }
  await page.waitForURL((url) => url.pathname === `/${targetLocale}` || url.pathname.startsWith(`/${targetLocale}/`));
  await waitForDocumentLocale(page, targetLocale);
}

/**
 * 等待页面根元素的界面语言属性与预期一致。
 */
export async function waitForDocumentLocale(page: Page, locale: Locale): Promise<void> {
  await page.waitForFunction((expected) => document.documentElement.lang === expected, locale);
}

/**
 * 打开公开站导航菜单并返回可见的菜单容器定位器。
 */
export async function openPublicMenu(page: Page): Promise<Locator> {
  const menuButton = page.locator('header.public-chrome:visible button[aria-haspopup="dialog"]');
  await menuButton.click();
  const menu = page.locator(".public-menu:visible");
  await menu.waitFor({ state: "visible" });
  return menu;
}

/**
 * 打开公开站菜单并点击指定索引或名称的导航链接，等待跳转完成。
 */
export async function navigateFromPublicMenu(
  page: Page,
  target: number | string,
  expectedPathname: string,
): Promise<void> {
  const menu = await openPublicMenu(page);
  if (typeof target === "number") {
    await menu.locator(".public-menu__links a").nth(target).click();
  } else {
    await menu.getByRole("link", { name: target, exact: true }).click();
  }
  await page.waitForURL((url) => url.pathname === expectedPathname);
}

/**
 * 等待连续几帧页面纵向滚动位置稳定，避免平滑滚动尚未结束即断言布局。
 */
export async function settleScroll(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<boolean>((resolve) => {
    let previous = window.scrollY;
    let stableFrames = 0;
    let frames = 0;
    const check = () => {
      const current = window.scrollY;
      stableFrames = Math.abs(current - previous) < 0.5 ? stableFrames + 1 : 0;
      previous = current;
      if (stableFrames >= 6 || frames++ >= 120) resolve(true);
      else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }));
}

export interface NavigateToHomeOptions {
  waitForCharacter?: boolean;
  timeout?: number;
}

/**
 * 导航至首页并等待内容槽位、角色阶段及可选的业务就绪条件稳定。
 */
export async function navigateToHome(
  page: Page,
  path: string,
  contentReady?: () => boolean,
  options: NavigateToHomeOptions = {},
): Promise<void> {
  const { waitForCharacter = true, timeout = 15_000 } = options;
  await page.goto(path, { waitUntil: "commit" });
  if (waitForCharacter) {
    await page.waitForFunction(
      () =>
        document.querySelectorAll("[data-home-content-slot]").length === 1 &&
        document.querySelector(".home-hero__character")?.getAttribute("data-character-stage") === "rendered",
      null,
      { timeout },
    );
  }
  if (contentReady) {
    await page.waitForFunction(contentReady, null, { timeout });
  }
}

/**
 * 在浏览器中访问页面并等待目标文本可见后返回响应与完整 HTML。
 */
export async function renderHtmlWhenVisible(
  browser: Browser,
  origin: string,
  path: string,
  visibleText: string,
  timeout = 20_000,
) {
  const page = await browser.newPage();
  try {
    const response = await page.goto(`${origin}${path}`);
    await page.getByText(visibleText, { exact: true }).first().waitFor({ state: "visible", timeout });
    return { response, html: await page.content() };
  } finally {
    await page.close();
  }
}
