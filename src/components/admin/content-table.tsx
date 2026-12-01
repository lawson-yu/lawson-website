"use client";

import { useSyncExternalStore, useState } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminIntlProvider } from "./admin-intl-provider";

const statuses = { DRAFT: "draft", PUBLISHED: "published", WITHDRAWN: "withdrawn" } as const;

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
  kind: "articles" | "projects";
  limit: number;
  featuredAction: (formData: FormData) => Promise<void>;
};

export function ContentTable(props: ContentTableProps) {
  return <AdminIntlProvider><ContentTableBody {...props} /></AdminIntlProvider>;
}

function ContentTableBody({ rows, kind, limit, featuredAction }: ContentTableProps) {
  const t = useTranslations("Admin");
  const featured = useTranslations("FeaturedManager");
  const [status, setStatus] = useState("ALL");
  const [selection, setSelection] = useState("ALL");
  // 水合会用服务端状态覆盖筛选器，脚本接管前的输入会被丢掉，所以先禁用。
  const hydrated = useSyncExternalStore(() => () => {}, () => true, () => false);
  const ordering = selection === "FEATURED";
  const ranked = rows.filter((row) => row.featuredRank !== null)
    .sort((left, right) => (left.featuredRank ?? 0) - (right.featuredRank ?? 0) || left.id.localeCompare(right.id));
  const active = ranked.filter((row) => row.status === "PUBLISHED");
  const visible = ordering ? ranked : rows.filter((row) => (
    (status === "ALL" || row.status === status) && (selection !== "UNFEATURED" || row.featuredRank === null)
  ));
  const tableLabel = t(kind === "articles" ? "articlesTitle" : "projectsTitle");

  return (
    <>
      <div className="admin-filters admin-content-filters">
        <div>
          <label htmlFor="admin-content-status">{t("contentStatus")}</label>
          <select id="admin-content-status" value={status} onChange={(event) => setStatus(event.target.value)} disabled={ordering || !hydrated}>
            <option value="ALL">{t("allStatus")}</option>
            {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="admin-content-featured">{t("featuredLabel")}</label>
          <select id="admin-content-featured" value={selection} disabled={!hydrated} onChange={(event) => {
            setSelection(event.target.value);
            if (event.target.value === "FEATURED") setStatus("ALL");
          }}>
            <option value="ALL">{t("allStatus")}</option>
            <option value="FEATURED">{t("featuredOnly")}</option>
            <option value="UNFEATURED">{t("unfeaturedOnly")}</option>
          </select>
        </div>
        <span className="admin-note">{featured("count", { count: ranked.length, limit })}</span>
      </div>
      {ordering && <p className="admin-note">{featured("description")}</p>}
      <div className="admin-table" role="region" tabIndex={0} aria-label={tableLabel}>
        <table>
          <thead>
            <tr>
              <th scope="col">{t("articleTitle")}</th>
              <th scope="col">{t("status")}</th>
              <th scope="col" className="admin-date-column">{t("lastModified")}</th>
              <th scope="col">{t("featuredLabel")}</th>
              <th scope="col">{t("actions")}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const statusLabel = t(statuses[row.status]);
              const activeIndex = active.indexOf(row);
              return (
                <tr key={row.id}>
                  <th scope="row">
                    {row.title}
                    {row.slug && <small className="admin-content-slug">{row.slug}</small>}
                    <small className="admin-date-inline"><time dateTime={row.updatedAt}>{row.updatedAt.slice(0, 10)}</time></small>
                  </th>
                  <td><span className="admin-status" data-status={statusLabel}>{statusLabel}</span></td>
                  <td className="admin-date-column"><time dateTime={row.updatedAt}>{row.updatedAt.slice(0, 10)}</time></td>
                  <td>
                    {row.featuredRank !== null && (
                      <>
                        <span>{t("featuredPosition", { rank: row.featuredRank })}</span>
                        {row.status === "WITHDRAWN" && <small className="admin-content-slug">{t("featuredHidden")}</small>}
                      </>
                    )}
                    {(row.featuredRank !== null || row.status === "PUBLISHED") && (
                      <form action={featuredAction} className="admin-content-actions">
                        <input type="hidden" name="id" value={row.id} />
                        <FeaturedButtons row={row} ordering={ordering} canAdd={ranked.length < limit}
                          canMoveUp={activeIndex > 0} canMoveDown={activeIndex >= 0 && activeIndex < active.length - 1} />
                      </form>
                    )}
                  </td>
                  <td>
                    <Link className="admin-table-action" href={`/admin/${kind}/${row.id}`}>
                      {t("editLabel")} <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {visible.length === 0 && (
          <p className="admin-empty" role="status">
            {rows.length === 0 ? t(kind === "articles" ? "noArticles" : "noProjects") : ordering ? featured("empty") : t("noContentInStatus")}
          </p>
        )}
      </div>
    </>
  );
}

function FeaturedButtons({ row, ordering, canAdd, canMoveUp, canMoveDown }: {
  row: AdminContentRow;
  ordering: boolean;
  canAdd: boolean;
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
      <Button type="submit" name="intent" value="remove" variant="ghost" size="sm" disabled={pending}>{t("remove")}</Button>
    </>
  );
}
