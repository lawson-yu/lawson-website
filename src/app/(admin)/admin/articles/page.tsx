import { Suspense } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { requireSiteOwner } from "@/server/auth";
import { getAdminArticles } from "@/server/articles";
import { updateFeaturedArticle } from "@/server/article-actions";
import { AdminShell } from "@/components/admin/admin-shell";
import { ContentTable } from "@/components/admin/content-table";
import "./articles-admin.css";

export default function AdminArticlesPage() {
  return (
    <Suspense fallback={<main className="admin-page" aria-busy="true" />}>
      <AdminArticlesContent />
    </Suspense>
  );
}

async function AdminArticlesContent() {
  const session = await requireSiteOwner();
  const articles = await getAdminArticles();
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });

  const rows = articles.map((article) => ({
    id: article.id,
    title: article.title || t("unnamedArticle"),
    status: article.status,
    updatedAt: article.updatedAt.toISOString(),
    featuredRank: article.featuredRank,
  }));

  return (
    <AdminShell activeSection="articles" userEmail={session.user.email} pageClassName="article-admin">
      <section aria-labelledby="admin-articles-heading">
        <div className="admin-head">
          <h1 id="admin-articles-heading">{t("articlesTitle")}</h1>
          <Link
            className={buttonVariants({ size: "lg", className: "admin-button admin-button--primary" })}
            href="/admin/articles/new"
          >
            <Plus size={17} aria-hidden="true" />
            {t("newArticle")}
          </Link>
        </div>

        <ContentTable kind="articles" rows={rows} limit={5} featuredAction={updateFeaturedArticle} />
      </section>
    </AdminShell>
  );
}
