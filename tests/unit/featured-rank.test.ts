import { describe, expect, test } from "vitest";
import {
  MAX_FEATURED_ARTICLES,
  MAX_FEATURED_PROJECTS,
  getFeaturedActionAvailability,
  getFeaturedRankCompaction,
  getFeaturedRankUpdates,
  type FeaturedEntry,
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

    // 达到上限时不允许再加入精选
    expect(
      getFeaturedActionAvailability({
        status: "PUBLISHED",
        featuredRank: null,
        featuredCount: MAX_FEATURED_PROJECTS,
        activeIndex: -1,
        activeCount: MAX_FEATURED_PROJECTS,
        limit: MAX_FEATURED_PROJECTS,
      }).canAdd,
    ).toBe(false);

    // 已撤下但保留槽位的内容允许移出，但不可上下移位
    expect(
      getFeaturedActionAvailability({
        status: "WITHDRAWN",
        featuredRank: 2,
        featuredCount: 3,
        activeIndex: -1,
        activeCount: 2,
        limit: MAX_FEATURED_ARTICLES,
      }),
    ).toEqual({
      canAdd: false,
      canRemove: true,
      canMoveUp: false,
      canMoveDown: false,
    });

    // 队列中间已发布项允许上下移位与移出
    expect(
      getFeaturedActionAvailability({
        status: "PUBLISHED",
        featuredRank: 2,
        featuredCount: 3,
        activeIndex: 1,
        activeCount: 3,
        limit: MAX_FEATURED_ARTICLES,
      }),
    ).toEqual({
      canAdd: false,
      canRemove: true,
      canMoveUp: true,
      canMoveDown: true,
    });
  });

  test("getFeaturedRankCompaction 只输出需要重新编号的项", () => {
    expect(
      getFeaturedRankCompaction([
        { id: "a", featuredRank: 1 },
        { id: "b", featuredRank: 3 },
        { id: "c", featuredRank: 5 },
      ]),
    ).toEqual([
      { id: "b", featuredRank: 2 },
      { id: "c", featuredRank: 3 },
    ]);
  });

  test("getFeaturedRankUpdates 处理新增、上限拦截、移出压缩与撤下占槽移位", () => {
    const a: FeaturedEntry = { id: "a", status: "PUBLISHED", featuredRank: 1 };
    const withdrawn: FeaturedEntry = { id: "w", status: "WITHDRAWN", featuredRank: 2 };
    const c: FeaturedEntry = { id: "c", status: "PUBLISHED", featuredRank: 3 };
    const candidate: FeaturedEntry = { id: "d", status: "PUBLISHED", featuredRank: null };
    const draft: FeaturedEntry = { id: "draft", status: "DRAFT", featuredRank: null };

    // 满容量拦截新增，草稿拦截新增
    expect(getFeaturedRankUpdates([a, withdrawn, c], candidate, "add", 3)).toBeNull();
    expect(getFeaturedRankUpdates([a], draft, "add", 3)).toBeNull();

    // 未满容量新增追加到队尾
    expect(getFeaturedRankUpdates([a, withdrawn], candidate, "add", 3)).toEqual({
      clearId: null,
      updates: [{ id: "d", featuredRank: 3 }],
    });

    // 已发布项上移时跳过 WITHDRAWN 占槽位，保持撤下内容原序号 2 不变
    expect(getFeaturedRankUpdates([a, withdrawn, c], c, "up", 5)).toEqual({
      clearId: null,
      updates: [
        { id: "c", featuredRank: 1 },
        { id: "a", featuredRank: 3 },
      ],
    });

    // 已发布项下移同样跳过 WITHDRAWN 槽位，边界外返回 null
    expect(getFeaturedRankUpdates([a, withdrawn, c], a, "down", 5)).toEqual({
      clearId: null,
      updates: [
        { id: "c", featuredRank: 1 },
        { id: "a", featuredRank: 3 },
      ],
    });
    expect(getFeaturedRankUpdates([a, withdrawn, c], a, "up", 5)).toBeNull();
    expect(getFeaturedRankUpdates([a, withdrawn, c], withdrawn, "up", 5)).toBeNull();

    // 移出中间撤下槽位并压缩后续序号
    expect(getFeaturedRankUpdates([a, withdrawn, c], withdrawn, "remove", 5)).toEqual({
      clearId: "w",
      updates: [{ id: "c", featuredRank: 2 }],
    });
  });
});
