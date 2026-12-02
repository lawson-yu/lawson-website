export type ContentFilters = {
  status: "ALL" | "DRAFT" | "PUBLISHED" | "WITHDRAWN";
  selection: "ALL" | "FEATURED" | "UNFEATURED";
  page: number;
};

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
