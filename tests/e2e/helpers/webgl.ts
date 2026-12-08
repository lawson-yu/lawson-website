import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";

declare global {
  interface Window {
    __webglEvents?: Array<{ name: string; status: string }>;
  }
}

/**
 * 禁用浏览器上下文或页面的 WebGL 上下文获取，用于验证静态点云降级路径。
 */
export async function disableWebgl(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...args: unknown[]
    ) {
      if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") {
        return null;
      }
      return (getContext as (this: HTMLCanvasElement, contextId: string, ...rest: unknown[]) => unknown).apply(
        this,
        [type, ...args],
      );
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/**
 * 为 WebGL2 画布注入 preserveDrawingBuffer，以便读取渲染像素验证帧变化。
 */
export async function preserveCanvasPixels(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      attributes?: WebGLContextAttributes,
    ) {
      const nextAttributes = type === "webgl2" ? { ...attributes, preserveDrawingBuffer: true } : attributes;
      return (getContext as (this: HTMLCanvasElement, contextId: string, options?: unknown) => unknown).call(
        this,
        type,
        nextAttributes,
      );
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/**
 * 监听 WebGL 上下文创建失败、丢失与恢复事件用于诊断。
 */
export async function observeWebglEvents(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__webglEvents = [];
    for (const name of ["webglcontextcreationerror", "webglcontextlost", "webglcontextrestored"]) {
      document.addEventListener(
        name,
        (event) => {
          const status = "statusMessage" in event ? String(event.statusMessage) : "";
          window.__webglEvents?.push({ name, status });
        },
        true,
      );
    }
  });
}

/**
 * 采集当前页面的首页角色阶段与 WebGL 画布状态诊断信息。
 */
export async function webglDiagnostics(page: Page) {
  return page.evaluate(() => ({
    stage: document.querySelector(".home-hero__character")?.getAttribute("data-character-stage") ?? null,
    visibility: document.visibilityState,
    canvases: [...document.querySelectorAll(".home-character__canvas canvas")].map((element) => {
      const canvas = element as HTMLCanvasElement;
      const gl = canvas.getContext("webgl2");
      return {
        visible: canvas.checkVisibility(),
        lost: gl?.isContextLost() ?? null,
        attributes: gl?.getContextAttributes() ?? null,
      };
    }),
    events: window.__webglEvents ?? [],
  }));
}

/**
 * 读取指定 WebGL2 画布当前的 RGBA 像素缓冲区。
 */
export async function readCanvasPixels(canvas: Locator): Promise<Buffer> {
  const base64 = await canvas.evaluate((element) => {
    const gl = (element as HTMLCanvasElement).getContext("webgl2");
    if (!gl?.getContextAttributes()?.preserveDrawingBuffer) {
      throw new Error("WebGL2 点云画布不可保留绘制缓冲");
    }
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let binary = "";
    for (let index = 0; index < pixels.length; index += 0x8000) {
      binary += String.fromCharCode(...pixels.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  });
  return Buffer.from(base64, "base64");
}

/**
 * 统计两帧像素缓冲区的差异像素估算量。
 */
export function countChangedPixels(first: Buffer, second: Buffer): number {
  expect(first.length, "点云像素尺寸应保持一致").toBe(second.length);
  let changed = 0;
  for (let index = 0; index < first.length; index += 4) {
    if (
      Math.abs(first[index] - second[index]) +
        Math.abs(first[index + 1] - second[index + 1]) +
        Math.abs(first[index + 2] - second[index + 2]) >
      60
    ) {
      changed += 1;
    }
  }
  return changed * 64;
}
