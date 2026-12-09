import { createTranslator } from "next-intl";
import { describe, expect, test } from "vitest";
import { articleScroll, formatShowcaseNumber, mobileArticleScrollOffset } from "@/app/[locale]/_components/showcase-motion";
import enMessages from "@/messages/en.json";
import zhMessages from "@/messages/zh.json";

describe("精选文章区滚动与移动端溢出平移", () => {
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

  test("移动端列表未超出视口高度时保持居中零偏移，超出时按滚动进度线性平移", () => {
    expect(mobileArticleScrollOffset(1, 3, 620, 844)).toBe(0);
    expect(mobileArticleScrollOffset(1, 3, 844, 844)).toBe(0);
    expect(mobileArticleScrollOffset(0, 1, 900, 700)).toBe(0);

    // 5 篇文章总高 980px、视口 700px（溢出 280px）时，随 progress ∈ [0, 4] 平移 [0, -280]
    expect(mobileArticleScrollOffset(0, 5, 980, 700)).toBe(0);
    expect(mobileArticleScrollOffset(2, 5, 980, 700)).toBe(-140);
    expect(mobileArticleScrollOffset(4, 5, 980, 700)).toBe(-280);
    expect(mobileArticleScrollOffset(6, 5, 980, 700)).toBe(-280);
    expect(mobileArticleScrollOffset(-1, 5, 980, 700)).toBe(0);
  });

  test("双语 messages 均定义补零两位的作品与能力序号标签", () => {
    expect(formatShowcaseNumber(0)).toBe("01");
    expect(formatShowcaseNumber(8)).toBe("09");
    expect(formatShowcaseNumber(9)).toBe("10");

    const zhT = createTranslator({ locale: "zh", messages: zhMessages, namespace: "Home" });
    const enT = createTranslator({ locale: "en", messages: enMessages, namespace: "Home" });

    expect(zhT("projectIndexLabel", { index: formatShowcaseNumber(0) })).toBe("作品 01");
    expect(zhT("serviceIndexLabel", { index: formatShowcaseNumber(2) })).toBe("能力 03");
    expect(enT("projectIndexLabel", { index: formatShowcaseNumber(0) })).toBe("PROJECT 01");
    expect(enT("serviceIndexLabel", { index: formatShowcaseNumber(2) })).toBe("CAPABILITY 03");
  });
});
