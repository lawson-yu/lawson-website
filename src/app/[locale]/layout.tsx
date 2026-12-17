import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { preload } from "react-dom";
import Script from "next/script";
import { connection } from "next/server";
import { PublicFooter } from "@/components/public-site/public-footer";
import { PublicNavigation } from "@/components/public-site/public-navigation";
import { DesktopSmoothScroll } from "@/components/public-site/desktop-smooth-scroll";
import { routing } from "@/i18n/routing";
import { DEFAULT_OG_IMAGE_PATH } from "@/lib/media-url";
import { getSiteOrigin, OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "@/lib/seo";
import "../globals.css";
import "@/components/public-site/public-site.scss";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  await connection();
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const t = await getTranslations({ locale, namespace: "Home" });

  return {
    metadataBase: new URL(getSiteOrigin()),
    title: "LAWSON",
    description: t("siteDescription"),
    openGraph: {
      siteName: "LAWSON",
      images: [
        {
          url: DEFAULT_OG_IMAGE_PATH,
          width: OG_IMAGE_WIDTH,
          height: OG_IMAGE_HEIGHT,
          alt: "LAWSON",
        },
      ],
    },
  };
}

async function Analytics() {
  await connection();
  const websiteId = process.env.UMAMI_WEBSITE_ID?.trim();
  if (!websiteId) return null;
  return <Script src="/analytics/script.js" data-website-id={websiteId} data-host-url="/" data-exclude-search="true" data-exclude-hash="true" />;
}
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  // 首屏标题与正文字体提前下载，减少字体替换带来的重排。
  for (const font of ["DM-Sans-Variable", "Titan-One-Regular"]) {
    preload(`/fonts/${font}.woff2`, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }

  const messages = await getMessages({ locale });
  const navigation = await getTranslations({ locale, namespace: "Navigation" });

  // 浏览器工具可能在水合前给根元素注入属性，例如 __gcrremoteframetoken。
  return (
    <html lang={locale} suppressHydrationWarning>
      <body>
        <NextIntlClientProvider messages={messages}>
          <DesktopSmoothScroll>
            <a className="public-skip-link" href="#public-main">{navigation("skipToContent")}</a>
            <Suspense fallback={null}>
              <PublicNavigation />
            </Suspense>
            <div className="public-content" id="public-main" tabIndex={-1}>{children}</div>
            <Suspense fallback={null}>
              <PublicFooter />
            </Suspense>
          </DesktopSmoothScroll>
          <Suspense fallback={null}><Analytics /></Suspense>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
