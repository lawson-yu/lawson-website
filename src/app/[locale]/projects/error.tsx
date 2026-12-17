"use client";

import { useTranslations } from "next-intl";
import { PublicCloud } from "@/components/public-site/public-cloud";
import { WorksBrowseLink } from "./_components/works-browse-link";
import "@/components/public-site/public-cloud.scss";

export default function ProjectsError({ retry }: { retry: () => void }) {
  const t = useTranslations("Projects");
  return (
    <main className="works-page">
      <header className="works-intro">
        <div className="works-intro__art"><PublicCloud variant="B" /></div>
        <div className="works-intro__frame">
          <div className="works-intro__wordmark" aria-hidden="true"><span>WORKS</span></div>
          <div className="works-intro__content"><h1>{t("title")}</h1><p>{t("description")}</p></div>
          <WorksBrowseLink label={t("browseAll")} />
        </div>
      </header>
      <section className="works-empty" id="works-grid" role="alert">
        <p>{t("loadError")}</p>
        <button className="works-browse" type="button" onClick={retry}>{t("retry")}</button>
      </section>
    </main>
  );
}
