import { describe, expect, test } from "vitest";
import { parseContentFilters } from "@/lib/admin-content-filters";

describe("parseContentFilters", () => {
  test("默认参数与非法值回退到全部分页第一页", () => {
    expect(parseContentFilters({})).toEqual({
      status: "ALL",
      selection: "ALL",
      page: 1,
    });

    expect(
      parseContentFilters({
        status: "UNKNOWN",
        selection: ["FEATURED"],
        page: "0",
      }),
    ).toEqual({
      status: "ALL",
      selection: "ALL",
      page: 1,
    });
  });

  test("合法筛选条件与页码按边界值规范化", () => {
    expect(
      parseContentFilters({
        status: "PUBLISHED",
        selection: "FEATURED",
        page: "3",
      }),
    ).toEqual({
      status: "PUBLISHED",
      selection: "FEATURED",
      page: 3,
    });

    expect(
      parseContentFilters({
        status: "WITHDRAWN",
        selection: "UNFEATURED",
        page: "999999",
      }),
    ).toEqual({
      status: "WITHDRAWN",
      selection: "UNFEATURED",
      page: 100000,
    });
  });

  test("纯逻辑单元测试在 Node 环境运行", () => {
    expect(typeof window).toBe("undefined");
  });
});
