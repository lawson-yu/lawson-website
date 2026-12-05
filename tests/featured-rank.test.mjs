import assert from "node:assert/strict";
import { test } from "node:test";
import "./register-paths.mjs";
import {
  getFeaturedActionAvailability,
  getFeaturedRankCompaction,
  MAX_FEATURED_ARTICLES,
  MAX_FEATURED_PROJECTS,
} from "../src/lib/featured-rank.ts";

test("精选容量、撤下槽位压缩和操作可用性共用领域规则", () => {
  assert.equal(MAX_FEATURED_ARTICLES, 5);
  assert.equal(MAX_FEATURED_PROJECTS, 3);
  assert.deepEqual(getFeaturedRankCompaction([
    { id: "a", status: "PUBLISHED", featuredRank: 1 },
    { id: "b", status: "WITHDRAWN", featuredRank: 3 },
  ]), [{ id: "b", featuredRank: 2 }]);
  assert.deepEqual(getFeaturedActionAvailability({
    status: "DRAFT", featuredRank: null, featuredCount: 2, activeIndex: -1, activeCount: 1, limit: MAX_FEATURED_ARTICLES,
  }), { canAdd: false, canRemove: false, canMoveUp: false, canMoveDown: false });
  assert.deepEqual(getFeaturedActionAvailability({
    status: "PUBLISHED", featuredRank: null, featuredCount: 2, activeIndex: -1, activeCount: 2, limit: MAX_FEATURED_PROJECTS,
  }), { canAdd: true, canRemove: false, canMoveUp: false, canMoveDown: false });
});
