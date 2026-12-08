import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { ArrowUpRight } from "lucide-react";
import { BackToTopLink } from "@/components/public-site/back-to-top-link";
import { SocialIcon } from "@/components/social-icon";
import { getSiteSetting } from "@/server/site-settings";

export async function PublicFooter() {
  const t = await getTranslations("Footer");
  const navigation = await getTranslations("Navigation");
  const home = await getTranslations("Home");
  const siteSetting = await getSiteSetting();
  const socialLinks = siteSetting?.socialLinks ?? [];
  const contactUrl = siteSetting?.contactUrl;

  return (
    <footer className="public-footer" id="contact">
      {contactUrl && (
        <div className="public-footer__contact">
          <h2>{t("contactLead")}<br /><span>{t("contactEmphasis")}</span></h2>
          <div>
            <p>{t("contactDescription")}</p>
            <p>{t("contactInvitation")}</p>
            <a
              className="public-footer__contact-link"
              href={contactUrl}
              data-umami-event="contact-click"
              data-umami-event-location="footer"
            >
              {contactUrl.toLowerCase().startsWith("mailto:")
                ? contactUrl.slice("mailto:".length).split("?")[0]
                : home("contact")}
              <ArrowUpRight aria-hidden="true" size={20} />
            </a>
          </div>
        </div>
      )}
      <div className="public-footer__navigation">
        <nav aria-label={t("navigation")}>
          <Link href="/">{navigation("home")}</Link>
          <Link href="/articles">{navigation("articles")}</Link>
          <Link href="/projects">{navigation("projects")}</Link>
          <Link href="/privacy">{t("privacy")}</Link>
          <a href="/rss.xml" data-umami-event="rss-click" data-umami-event-feed="all">{t("rssAll")}</a>
          <a href="/rss/articles.xml" data-umami-event="rss-click" data-umami-event-feed="articles">{t("rssArticles")}</a>
          <a href="/rss/projects.xml" data-umami-event="rss-click" data-umami-event-feed="projects">{t("rssProjects")}</a>
        </nav>
        {socialLinks.length > 0 && (
          <nav className="public-footer__links" aria-label={t("socialNavigation")}>
            {socialLinks.map((socialLink) => {
              return (
                <a
                  key={`${socialLink.name}-${socialLink.url}`}
                  href={socialLink.url}
                  target="_blank"
                  rel="noreferrer"
                  data-umami-event="social-outbound"
                  data-umami-event-platform={socialLink.name.trim()}
                >
                  <SocialIcon icon={socialLink.icon} />
                  <span>{socialLink.name}</span>
                  <ArrowUpRight aria-hidden="true" size={15} />
                </a>
              );
            })}
          </nav>
        )}
      </div>
      <Link className="public-footer__wordmark" href="/" aria-label={`LAWSON · ${navigation("home")}`}>LAWSON</Link>
      <div className="public-footer__bottom">
        <span>© Lawson</span>
        <BackToTopLink label={t("backToTop")} />
      </div>
    </footer>
  );
}
