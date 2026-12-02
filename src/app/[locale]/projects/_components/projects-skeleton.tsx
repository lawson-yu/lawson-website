import { getTranslations } from "next-intl/server";

export async function ProjectsSkeleton() {
  const t = await getTranslations("Projects");
  return (
    <main className="works-page" aria-busy="true" aria-label={t("loading")}>
      <div className="works-intro works-skeleton-intro" aria-hidden="true">
        <div className="works-intro__frame"><div className="works-skeleton-line" /><div className="works-skeleton-line" /></div>
      </div>
      <div className="works-grid" aria-hidden="true">
        {[1, 2, 3].map((item) => <div className="works-skeleton-card" key={item} />)}
      </div>
    </main>
  );
}
