import { getTranslations } from "next-intl/server";

export async function ArticlesSkeleton() {
  const t = await getTranslations("Articles");
  return (
    <main className="articles-index" aria-busy="true" aria-label={t("loading")}>
      <div className="articles-index__hero articles-index__skeleton-hero" aria-hidden="true">
        <div className="articles-index__hero-content">
          <div className="articles-index__skeleton-line" />
          <div className="articles-index__skeleton-line articles-index__skeleton-line--wide" />
        </div>
      </div>
      <section className="articles-index__section" aria-hidden="true">
        <div className="articles-index__skeleton-line" />
        <div className="articles-index__grid articles-index__skeleton-grid">
          {[1, 2, 3].map((item) => <div className="articles-index__skeleton-card" key={item} />)}
        </div>
      </section>
    </main>
  );
}
