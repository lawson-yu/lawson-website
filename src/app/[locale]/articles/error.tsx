"use client";

import { useTranslations } from "next-intl";
import { ArrowDown } from "lucide-react";
import { PublicCloud } from "@/components/public-site/public-cloud";
import "@/components/public-site/public-cloud.scss";

export default function ArticlesError({ retry }: { retry: () => void }) {
  const t = useTranslations("Articles");

  return (
    <main className="articles-index">
      <header className="articles-index__hero">
        <PublicCloud variant="B" />
        <div className="articles-index__hero-content">
          <span className="articles-index__wordmark" aria-hidden="true">ARTICLES</span>
          <div><h1>{t("title")}</h1><p>{t("description")}</p></div>
          <a className="articles-index__browse" href="#articles-index-title">
            {t("allTags")} <ArrowDown size={17} aria-hidden="true" />
          </a>
        </div>
      </header>
      <section className="articles-index__section" aria-labelledby="articles-index-title">
        <h2 id="articles-index-title">{t("allTags")}</h2>
        <div className="articles-index__empty" role="alert">
          <p>{t("loadError")}</p>
          <button className="articles-index__search-clear" type="button" onClick={retry}>{t("retry")}</button>
        </div>
      </section>
    </main>
  );
}
