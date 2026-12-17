import { describe, expect, it } from "vitest";
import { isOptimizableImageSrc, mediaHostsFromBaseUrls, parseOptimizableHosts } from "@/lib/image-optimization";

describe("图片优化白名单", () => {
  it("只提取合法 https 媒体主机", () => {
    expect(
      mediaHostsFromBaseUrls(["https://media.example.com/", "http://insecure.test", "", undefined, "not a url"]),
    ).toEqual(["media.example.com"]);
    expect(parseOptimizableHosts(" Media.Example.com ,, a.b ")).toEqual(["media.example.com", "a.b"]);
  });

  it("仅优化站内静态图片与已配置主机，其余保持原样", () => {
    const hosts = ["media.example.com"];
    expect(isOptimizableImageSrc("/images/default-card-cover.webp", hosts)).toBe(true);
    expect(isOptimizableImageSrc("/uploads/a.jpg", hosts)).toBe(false);
    expect(isOptimizableImageSrc("https://media.example.com/a.jpg", hosts)).toBe(true);
    expect(isOptimizableImageSrc("https://other.example.com/a.jpg", hosts)).toBe(false);
    expect(isOptimizableImageSrc("//media.example.com/a.jpg", hosts)).toBe(false);
  });
});
