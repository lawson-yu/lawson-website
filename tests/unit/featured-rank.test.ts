import { describe, expect, test } from "vitest";
import {
  MAX_FEATURED_ARTICLES,
  MAX_FEATURED_PROJECTS,
  getFeaturedActionAvailability,
} from "@/lib/featured-rank";

describe("featured-rank", () => {
  test("精选容量与后台按钮可用性规则", () => {
    expect(MAX_FEATURED_ARTICLES).toBe(5);
    expect(MAX_FEATURED_PROJECTS).toBe(3);

    expect(
      getFeaturedActionAvailability({
        status: "DRAFT",
        featuredRank: null,
        featuredCount: 2,
        activeIndex: -1,
        activeCount: 1,
        limit: MAX_FEATURED_ARTICLES,
      }),
    ).toEqual({
      canAdd: false,
      canRemove: false,
      canMoveUp: false,
      canMoveDown: false,
    });

    expect(
      getFeaturedActionAvailability({
        status: "PUBLISHED",
        featuredRank: null,
        featuredCount: 2,
        activeIndex: -1,
        activeCount: 2,
        limit: MAX_FEATURED_PROJECTS,
      }),
    ).toEqual({
      canAdd: true,
      canRemove: false,
      canMoveUp: false,
      canMoveDown: false,
    });
  });
});
