import { getAdminArticles } from "@/server/articles";
import { updateFeaturedArticle } from "@/server/content-actions";
import { MAX_FEATURED_ARTICLES } from "@/lib/featured-rank";
import { AdminContentListPage } from "../_components/admin-content-list-page";
import "./articles-admin.scss";

export default function AdminArticlesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <AdminContentListPage
      searchParams={searchParams}
      kind="articles"
      className="article-admin"
      headingId="admin-articles-heading"
      titleKey="articlesTitle"
      unnamedTitleKey="unnamedArticle"
      createLabelKey="newArticle"
      limit={MAX_FEATURED_ARTICLES}
      loadPage={getAdminArticles}
      featuredAction={updateFeaturedArticle}
      mapRow={(article, unnamedTitle) => ({
        id: article.id,
        title: article.title || unnamedTitle,
        status: article.status,
        updatedAt: article.updatedAt.toISOString(),
        featuredRank: article.featuredRank,
      })}
    />
  );
}
