import "server-only";

import { connection } from "next/server";
import { getContentLocale } from "@/lib/content-language";
import { resolveProjectCardTarget } from "@/lib/project-card-target";
import { getSiteOrigin } from "@/lib/seo";
import { getPublishedArticleFeedEntries } from "@/server/articles";
import { getPublishedProjects } from "@/server/projects";

type FeedKind = "all" | "articles" | "projects";
type FeedItem = { id: string; title: string; description: string; link: string; date: Date };

function xml(value: string) {
  return value.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export async function rssResponse(kind: FeedKind) {
  await connection();
  const origin = getSiteOrigin();
  const [articles, projects] = await Promise.all([
    kind === "projects" ? [] : getPublishedArticleFeedEntries(),
    kind === "articles" ? [] : getPublishedProjects(),
  ]);
  const items: FeedItem[] = [];
  for (const article of articles) {
    if (!article.slug || !article.firstPublishedAt) continue;
    items.push({ id: `article:${article.id}`, title: article.title, description: article.excerpt,
      link: `${origin}/${getContentLocale(article.bodyLanguage)}/articles/${article.slug}`, date: article.firstPublishedAt });
  }
  for (const project of projects) {
    const target = resolveProjectCardTarget(project);
    if (target.kind === "UNAVAILABLE" || !project.firstPublishedAt) continue;
    const link = target.kind === "EXTERNAL" ? target.href : `${origin}/${getContentLocale(project.contentLanguage)}${target.href}`;
    items.push({ id: `project:${project.id}`, title: project.name, description: project.description, link, date: project.firstPublishedAt });
  }
  items.sort((a, b) => b.date.getTime() - a.date.getTime() || a.id.localeCompare(b.id));
  const entries = items.map((item) => `<item><title>${xml(item.title)}</title><description>${xml(item.description)}</description><link>${xml(item.link)}</link><guid isPermaLink="false">${xml(item.id)}</guid><pubDate>${item.date.toUTCString()}</pubDate></item>`).join("");
  const titles = { all: "LAWSON · 全部内容", articles: "LAWSON · 文章", projects: "LAWSON · 作品" };
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${xml(titles[kind])}</title><link>${xml(origin)}</link><description>${xml(titles[kind])}</description>${entries}</channel></rss>`, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
}
