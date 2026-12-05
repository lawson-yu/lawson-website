import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { requireSiteOwner } from "@/server/auth";
import { getAdminArticles } from "@/server/articles";
import { updateFeaturedArticle } from "@/server/article-actions";
import { parseContentFilters } from "@/lib/admin-content-filters";
import { MAX_FEATURED_ARTICLES } from "@/lib/featured-rank";
import { ContentTable } from "@/components/admin/content-table";
import { ContentTableError } from "@/components/admin/content-table-error";
import { ContentTableSkeleton } from "@/components/admin/content-table-skeleton";
import "./articles-admin.scss";

export default function AdminArticlesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ContentTableSkeleton />}>
      <AdminArticlesContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminArticlesContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireSiteOwner();
  const filters = parseContentFilters(await searchParams);
  const result = await getAdminArticles(filters).catch(() => null);
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  if (!result) return <div className="article-admin"><section><div className="admin-head"><h1>{t("articlesTitle")}</h1></div><ContentTableError /></section></div>;
  const articles = result.rows;

  const toRow = (article: typeof articles[number]) => ({
    id: article.id,
    title: article.title || t("unnamedArticle"),
    status: article.status,
    updatedAt: article.updatedAt.toISOString(),
    featuredRank: article.featuredRank,
  });
  const rows = articles.map(toRow);

  return (
    <div className="article-admin">
      <section aria-labelledby="admin-articles-heading">
        <div className="admin-head">
          <h1 id="admin-articles-heading">{t("articlesTitle")}</h1>

        </div>

        <ContentTable kind="articles" rows={rows} ranked={result.ranked.map(toRow)} filters={{ ...filters, page: result.page }} total={result.total} pages={result.pages} pageSize={result.pageSize} allCount={result.allCount} limit={MAX_FEATURED_ARTICLES} featuredAction={updateFeaturedArticle} createLabel={t("newArticle")} />
      </section>
    </div>
  );
}
