import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { requireSiteOwner } from "@/server/auth";
import type { AdminContentPage } from "@/server/content-lifecycle";
import { parseContentFilters, type ContentFilters } from "@/lib/admin-content-filters";
import { ContentTable, ContentTableError, ContentTableSkeleton, type AdminContentRow } from "@/components/admin/content-table";

type AdminContentListPageProps<TRow> = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  kind: "articles" | "projects";
  className: string;
  headingId: string;
  titleKey: "articlesTitle" | "projectsTitle";
  unnamedTitleKey: "unnamedArticle" | "unnamedProject";
  createLabelKey: "newArticle" | "newProject";
  descriptionKey?: "projectsDescription";
  publicLink?: {
    href: string;
    labelKey: "viewPublicProjects";
  };
  limit: number;
  loadPage: (filters: ContentFilters) => Promise<AdminContentPage<TRow>>;
  featuredAction: (formData: FormData) => Promise<void>;
  mapRow: (item: TRow, unnamedTitle: string) => AdminContentRow;
};

/** 后台内容列表页公共编排壳，统一处理 Suspense 骨架屏、鉴权、筛选解析与错误兜底。 */
export function AdminContentListPage<TRow>(props: AdminContentListPageProps<TRow>) {
  return (
    <Suspense fallback={<ContentTableSkeleton />}>
      <AdminContentListBody {...props} />
    </Suspense>
  );
}

async function AdminContentListBody<TRow>({
  searchParams,
  kind,
  className,
  headingId,
  titleKey,
  unnamedTitleKey,
  createLabelKey,
  descriptionKey,
  publicLink,
  limit,
  loadPage,
  featuredAction,
  mapRow,
}: AdminContentListPageProps<TRow>) {
  await requireSiteOwner();
  const filters = parseContentFilters(await searchParams);
  const result = await loadPage(filters).catch(() => null);
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });

  if (!result) {
    return (
      <div className={className}>
        <section>
          <div className="admin-head">
            <h1>{t(titleKey)}</h1>
          </div>
          <ContentTableError />
        </section>
      </div>
    );
  }

  const unnamedTitle = t(unnamedTitleKey);
  const toRow = (item: TRow) => mapRow(item, unnamedTitle);

  return (
    <div className={className}>
      <section aria-labelledby={headingId}>
        <div className="admin-head">
          <h1 id={headingId}>{t(titleKey)}</h1>
          {publicLink && (
            <div className="admin-actions">
              <Link
                className={buttonVariants({ variant: "outline", size: "lg", className: "admin-button" })}
                href={publicLink.href}
                target="_blank"
                rel="noreferrer"
              >
                {t(publicLink.labelKey)} <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </div>
          )}
        </div>
        {descriptionKey && <p className="admin-note">{t(descriptionKey)}</p>}

        <ContentTable
          kind={kind}
          rows={result.rows.map(toRow)}
          ranked={result.ranked.map(toRow)}
          filters={{ ...filters, page: result.page }}
          total={result.total}
          pages={result.pages}
          pageSize={result.pageSize}
          allCount={result.allCount}
          limit={limit}
          featuredAction={featuredAction}
          createLabel={t(createLabelKey)}
        />
      </section>
    </div>
  );
}
