import { describe, expect, test } from "vitest";
import { articleScroll, formatShowcaseNumber } from "@/app/[locale]/_components/showcase-motion";

describe("精选文章区滚动与序号格式化", () => {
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

  test("formatShowcaseNumber 输出补零两位的展示序号并防呆异常输入", () => {
    expect(formatShowcaseNumber(0)).toBe("01");
    expect(formatShowcaseNumber(8)).toBe("09");
    expect(formatShowcaseNumber(9)).toBe("10");
    expect(formatShowcaseNumber(-3)).toBe("01");
    expect(formatShowcaseNumber(Number.NaN)).toBe("01");
  });
});
