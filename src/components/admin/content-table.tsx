"use client";

import { useSyncExternalStore, useTransition } from "react";
import { useRouter, usePathname } from "next/navigation";
import type { ContentFilters } from "@/lib/admin-content-filters";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { ContentRowActions } from "./content-row-actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "./admin-intl-provider";
import { getFeaturedActionAvailability } from "@/lib/featured-rank";
import { ADMIN_CONTENT_PAGE_SIZE } from "@/lib/admin-content-pagination";

const statuses = { DRAFT: "draft", PUBLISHED: "published", WITHDRAWN: "withdrawn" } as const;
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export type AdminContentRow = {
  id: string;
  title: string;
  slug?: string;
  status: keyof typeof statuses;
  updatedAt: string;
  featuredRank: number | null;
};

type ContentTableProps = {
  rows: AdminContentRow[];
  ranked: AdminContentRow[];
  filters: ContentFilters;
  total: number;
  pages: number;
  pageSize: number;
  allCount: number;
  createLabel: string;
  kind: "articles" | "projects";
  limit: number;
  featuredAction: (formData: FormData) => Promise<void>;
};

export function ContentTable(props: ContentTableProps) {
  return <AdminIntlProvider><ContentTableBody {...props} /></AdminIntlProvider>;
}

function ContentTableBody({ rows, ranked, filters, total, pages, pageSize = ADMIN_CONTENT_PAGE_SIZE, allCount, createLabel, kind, limit, featuredAction }: ContentTableProps) {
  const t = useTranslations("Admin");
  const featured = useTranslations("FeaturedManager");
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const { status, selection, page } = filters;
  const ordering = selection === "FEATURED";
  const active = ranked.filter((row) => row.status === "PUBLISHED");
  const visible = rows;
  function navigate(next: ContentFilters) {
    const params = new URLSearchParams();
    if (next.status !== "ALL") params.set("status", next.status);
    if (next.selection !== "ALL") params.set("selection", next.selection);
    if (next.page > 1) params.set("page", String(next.page));
    const query = params.toString();
    startTransition(() => router.push(`${pathname}${query ? `?${query}` : ""}`, { scroll: false }));
  }
  const tableLabel = t(kind === "articles" ? "articlesTitle" : "projectsTitle");

  return (
    <>
      <div className="admin-filters admin-content-filters">
        <div>
          <label htmlFor="admin-content-status">{t("contentStatus")}</label>
          <Select value={status} onValueChange={(value) => { if (value) navigate({ ...filters, status: value as ContentFilters["status"], page: 1 }); }} disabled={!ready || ordering}>
            <SelectTrigger id="admin-content-status"><SelectValue>{status === "ALL" ? t("allStatus") : t(statuses[status])}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("allStatus")}</SelectItem>
              {Object.entries(statuses).map(([value, label]) => <SelectItem key={value} value={value}>{t(label)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label htmlFor="admin-content-featured">{t("featuredLabel")}</label>
          <Select value={selection} disabled={!ready} onValueChange={(value) => {
            if (!value) return;
            const next = value as ContentFilters["selection"];
            navigate({ ...filters, selection: next, status: next === "FEATURED" ? "ALL" : status, page: 1 });
          }}>
            <SelectTrigger id="admin-content-featured"><SelectValue>{t(selection === "ALL" ? "allStatus" : selection === "FEATURED" ? "featuredOnly" : "unfeaturedOnly")}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("allStatus")}</SelectItem>
              <SelectItem value="FEATURED">{t("featuredOnly")}</SelectItem>
              <SelectItem value="UNFEATURED">{t("unfeaturedOnly")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <span className="admin-note">{featured("count", { count: ranked.length, limit })}</span>
        <Link className={buttonVariants({ size: "lg", className: "admin-button admin-create-link ml-auto" })} href={`/admin/${kind}/new`}>{createLabel}</Link>
      </div>
      {pending && <p role="status">{t("updatingList")}</p>}
      {ordering && <p className="admin-note">{featured("description")}</p>}
      <div className="admin-table" role="region" tabIndex={0} aria-label={tableLabel}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("articleTitle")}</TableHead>
              <TableHead scope="col">{t("status")}</TableHead>
              <TableHead scope="col" className="admin-date-column">{t("lastModified")}</TableHead>
              <TableHead scope="col">{t("featuredLabel")}</TableHead>
              <TableHead scope="col">{t("actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((row) => {
              const statusLabel = t(statuses[row.status]);
              const activeIndex = active.findIndex((item) => item.id === row.id);
              const availability = getFeaturedActionAvailability({ status: row.status, featuredRank: row.featuredRank, featuredCount: ranked.length, activeIndex, activeCount: active.length, limit });
              return (
                <TableRow key={row.id}>
                  <TableHead scope="row">
                    {row.title}
                    {row.slug && <small className="admin-content-slug">{row.slug}</small>}
                    <small className="admin-date-inline"><time dateTime={row.updatedAt}>{row.updatedAt.slice(0, 10)}</time></small>
                  </TableHead>
                  <TableCell><Badge variant="outline" className="admin-status" data-status={statusLabel}>{statusLabel}</Badge></TableCell>
                  <TableCell className="admin-date-column"><time dateTime={row.updatedAt}>{row.updatedAt.slice(0, 10)}</time></TableCell>
                  <TableCell>
                    {row.featuredRank !== null && (
                      <>
                        <span>{t("featuredPosition", { rank: row.featuredRank })}</span>
                        {row.status === "WITHDRAWN" && <small className="admin-content-slug">{t("featuredHidden")}</small>}
                      </>
                    )}
                    {(row.featuredRank !== null || row.status === "PUBLISHED") && (
                      <form action={featuredAction} className="admin-content-actions">
                        <input type="hidden" name="id" value={row.id} />
                        <FeaturedButtons row={row} ordering={ordering} canAdd={availability.canAdd}
                          canRemove={availability.canRemove} canMoveUp={availability.canMoveUp} canMoveDown={availability.canMoveDown} />
                      </form>
                    )}
                  </TableCell>
                  <TableCell>
                    <ContentRowActions row={row} kind={kind} onDeleted={() => {
                      if (!ordering && page > 1 && page === pages && total % pageSize === 1) navigate({ ...filters, page: page - 1 });
                    }} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {visible.length === 0 && (
          <p className="admin-empty" role="status">
            {allCount === 0 ? t(kind === "articles" ? "noArticles" : "noProjects") : ordering ? featured("empty") : t("noContentInStatus")}
            {allCount > 0 && (status !== "ALL" || selection !== "ALL") && <Button variant="ghost" onClick={() => navigate({ status: "ALL", selection: "ALL", page: 1 })}>{t("clearFilters")}</Button>}
          </p>
        )}
      </div>
      {!ordering && total > pageSize && <nav aria-label={t("pagination")} className="flex items-center justify-end gap-3 mt-4">
        <Button variant="outline" disabled={page <= 1 || pending} onClick={() => navigate({ ...filters, page: page - 1 })}>{t("previousPage")}</Button>
        <span>{t("pageCount", { page, count: pages })}</span>
        <Button variant="outline" disabled={page >= pages || pending} onClick={() => navigate({ ...filters, page: page + 1 })}>{t("nextPage")}</Button>
      </nav>}
    </>
  );
}

function FeaturedButtons({ row, ordering, canAdd, canRemove, canMoveUp, canMoveDown }: {
  row: AdminContentRow;
  ordering: boolean;
  canAdd: boolean;
  canRemove: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const t = useTranslations("FeaturedManager");
  const { pending } = useFormStatus();
  if (row.featuredRank === null) {
    return <Button type="submit" name="intent" value="add" variant="ghost" size="sm" disabled={pending || !canAdd} title={canAdd ? undefined : t("limitReached")}>{t("add")}</Button>;
  }
  return (
    <>
      {ordering && row.status === "PUBLISHED" && (
        <>
          <Button type="submit" name="intent" value="up" variant="ghost" size="sm" disabled={pending || !canMoveUp} aria-label={t("moveUpFor", { title: row.title })}>{t("moveUp")}</Button>
          <Button type="submit" name="intent" value="down" variant="ghost" size="sm" disabled={pending || !canMoveDown} aria-label={t("moveDownFor", { title: row.title })}>{t("moveDown")}</Button>
        </>
      )}
      <Button type="submit" name="intent" value="remove" variant="ghost" size="sm" disabled={pending || !canRemove}>{t("remove")}</Button>
    </>
  );
}
