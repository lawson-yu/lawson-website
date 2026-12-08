/** 后台内容列表单页条数上限。 */
export const ADMIN_CONTENT_PAGE_SIZE = 10;

export type ContentFilters = {
  status: "ALL" | "DRAFT" | "PUBLISHED" | "WITHDRAWN";
  selection: "ALL" | "FEATURED" | "UNFEATURED";
  page: number;
};

/** 解析并规范化后台内容列表的筛选与分页查询参数。 */
export function parseContentFilters(params: Record<string, string | string[] | undefined>): ContentFilters {
  const status = params.status;
  const selection = params.selection;
  const page = Number(params.page);
  return {
    status: status === "DRAFT" || status === "PUBLISHED" || status === "WITHDRAWN" ? status : "ALL",
    selection: selection === "FEATURED" || selection === "UNFEATURED" ? selection : "ALL",
    page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, 100000) : 1,
  };
}
