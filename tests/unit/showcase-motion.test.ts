import { describe, expect, test } from "vitest";
import { articleScroll, formatShowcaseNumber, resolveMobileArticleEntered } from "@/app/[locale]/_components/showcase-motion";

describe("精选文章区滚动、移动端整组入场阈值与序号格式化", () => {
  test("articleScroll 在完整行程内给出平滑进度、显隐与桌面端吸附点", () => {
    const start = articleScroll(0, 800, 3);
    expect(start.progress).toBe(0);
    expect(start.reveal).toBe(0);
    expect(start.snap).toBeNull();

    const mid = articleScroll(0.8 * 800 + 0.5 * 800, 800, 3);
    expect(mid.progress).toBeCloseTo(1, 5);
    expect(mid.reveal).toBe(1);
    expect(mid.snap).toBeCloseTo(1.3 * 800, 5);

    const exiting = articleScroll(2.3 * 800, 800, 3);
    expect(exiting.progress).toBe(2);
    expect(exiting.reveal).toBeCloseTo(0, 5);
  });

  test("resolveMobileArticleEntered 使用滞回阈值控制移动端整组入场与退场", () => {
    const vh = 800;
    const count = 3;
    // 未入场时需跨过 0.38 * vh 才触发入场
    expect(resolveMobileArticleEntered(0.3 * vh, vh, count, false)).toBe(false);
    expect(resolveMobileArticleEntered(0.38 * vh, vh, count, false)).toBe(true);

    // 已入场后在滞回区间 (0.24 * vh ~ 0.38 * vh) 保持入场不闪烁，低于 0.24 * vh 才退场
    expect(resolveMobileArticleEntered(0.3 * vh, vh, count, true)).toBe(true);
    expect(resolveMobileArticleEntered(0.23 * vh, vh, count, true)).toBe(false);

    // 接近末尾时超过 exitEnd 整组退场
    const trackEnd = (0.8 + (count - 1) * 0.5 + 0.35) * vh;
    expect(resolveMobileArticleEntered(trackEnd, vh, count, true)).toBe(true);
    expect(resolveMobileArticleEntered(trackEnd + 0.15 * vh, vh, count, true)).toBe(false);

    // 异常参数防呆
    expect(resolveMobileArticleEntered(400, 0, count, false)).toBe(false);
    expect(resolveMobileArticleEntered(400, vh, 0, false)).toBe(false);
  });

  test("formatShowcaseNumber 输出补零两位的展示序号并防呆异常输入", () => {
    expect(formatShowcaseNumber(0)).toBe("01");
    expect(formatShowcaseNumber(8)).toBe("09");
    expect(formatShowcaseNumber(9)).toBe("10");
    expect(formatShowcaseNumber(-3)).toBe("01");
    expect(formatShowcaseNumber(Number.NaN)).toBe("01");
  });
});
