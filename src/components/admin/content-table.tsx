"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { useRouter, usePathname } from "next/navigation";
import type { ContentFilters } from "@/lib/admin-content-filters";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Menu } from "@base-ui/react/menu";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "./admin-intl-provider";
import { manageContent } from "@/server/content-actions";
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

/** 后台内容列表单行操作菜单与删除确认弹窗。 */
function ContentRowActions({ row, kind, onDeleted }: { row: AdminContentRow; kind: "articles" | "projects"; onDeleted: () => void }) {
  const t = useTranslations("ContentActions");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [pending, startTransition] = useTransition();
  function run(intent: "withdraw" | "remove" | "delete") {
    setError(false);
    startTransition(async () => {
      const success = await manageContent(kind, row.id, intent).catch(() => false);
      if (!success) { setError(true); setOpen(false); return; }
      setOpen(false);
      if (intent === "delete") onDeleted();
      router.refresh();
    });
  }
  const itemClass = "cursor-pointer rounded-sm px-3 py-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground";
  return (
    <>
      <Menu.Root>
        <Menu.Trigger render={<Button variant="ghost" size="sm" />} disabled={pending}>{t("menu")}</Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={4} className="z-50 dark">
            <Menu.Popup className="flex min-w-40 flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
              <Menu.Item className={itemClass} render={<Link href={`/admin/${kind}/${row.id}`} />}>{t("edit")}</Menu.Item>
              {row.status === "PUBLISHED" && <Menu.Item className={itemClass} onClick={() => run("withdraw")}>{t("withdraw")}</Menu.Item>}
              {row.featuredRank !== null && <Menu.Item className={itemClass} onClick={() => run("remove")}>{t("remove")}</Menu.Item>}
              {row.status !== "PUBLISHED" && <Menu.Item className={itemClass} onClick={() => setOpen(true)}>{t("delete")}</Menu.Item>}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {error && <p role="alert" className="text-sm text-destructive">{t("failed")}</p>}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="dark">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("confirmDescription", { title: row.title })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("cancel")}</AlertDialogCancel>
            <Button variant="destructive" disabled={pending} onClick={() => run("delete")}>{t("confirm")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** 后台内容列表加载失败提示与重试操作。 */
export function ContentTableError() {
  const router = useRouter();
  const t = useTranslations("Admin");
  return (
    <div className="admin-table p-6 space-y-4" role="alert">
      <p>{t("loadFailed")}</p>
      <Button onClick={() => router.refresh()}>{t("retry")}</Button>
    </div>
  );
}

/** 后台内容列表骨架屏占位。 */
export function ContentTableSkeleton() {
  return (
    <div className="admin-page" aria-busy="true" aria-label="加载中">
      <Skeleton className="h-8 w-40 mb-8" />
      <div className="flex gap-4 mb-4"><Skeleton className="h-10 w-40" /><Skeleton className="h-10 w-40" /></div>
      <div className="admin-table">
        <table><thead><tr>{[0, 1, 2, 3, 4].map((column) => <th key={column}><Skeleton className="h-4 w-20" /></th>)}</tr></thead>
          <tbody>{[0, 1, 2, 3, 4].map((row) => <tr key={row}>{[0, 1, 2, 3, 4].map((column) => <td key={column}><Skeleton className="h-5 w-20" /></td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
