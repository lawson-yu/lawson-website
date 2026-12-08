import { devices, expect, type Page } from "@playwright/test";

type DeviceDescriptor = (typeof devices)[string];

export type MobileDeviceOptions = Omit<DeviceDescriptor, "defaultBrowserType"> & {
  reducedMotion?: "reduce" | "no-preference";
};

/**
 * 清洗 Playwright 预设设备描述符（移除 defaultBrowserType，避免与 project 级浏览器配置冲突）
 * 并按需覆盖视口尺寸或 reducedMotion 等选项。
 */
export function toMobileDeviceOptions(
  device: DeviceDescriptor,
  overrides: Partial<MobileDeviceOptions> = {},
): MobileDeviceOptions {
  const options: Partial<DeviceDescriptor> & Partial<MobileDeviceOptions> = {
    ...device,
    ...overrides,
  };
  delete options.defaultBrowserType;
  return options as MobileDeviceOptions;
}

/**
 * 断言页面未产生横向溢出；传入 expectedWidth 时同时校验视口与内容宽度均等于目标宽度。
 */
export async function assertViewportWidth(page: Page, expectedWidth?: number): Promise<void> {
  const { clientWidth, scrollWidth } = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  if (expectedWidth !== undefined) {
    expect([clientWidth, scrollWidth], "页面须保持视口宽度").toEqual([
      expectedWidth,
      expectedWidth,
    ]);
    return;
  }
  expect(scrollWidth, "页面不应撑宽视口").toBe(clientWidth);
}
