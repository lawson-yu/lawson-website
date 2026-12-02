import { cacheLife, cacheTag } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ArrowRight } from "lucide-react";
import { requireSiteOwner } from "@/server/auth";
import { listVisitorRecords, countVisitorRecords, VISITOR_RECORDS_CACHE_TAG } from "@/server/visitors";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { VisitorPagePending } from "./visitor-page-pending";
import { VISITOR_RECORD_RETENTION_MONTHS } from "@/lib/visitor-retention";
import { DeleteVisitorForm, PruneVisitorRecordsForm, VisitorDeleteFeedback } from "./visitor-forms";

async function getCachedVisitorRecords(page: number) {
  "use cache";
  cacheLife("seconds");
  cacheTag(VISITOR_RECORDS_CACHE_TAG);
  const count = await countVisitorRecords();
  const currentPage = Math.min(page, Math.max(1, Math.ceil(count / 10)));
  return { visitors: await listVisitorRecords(currentPage), count, currentPage };
}

const formatTime = (date: Date) =>
  new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date) + " UTC";

export default async function AdminVisitorsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  return (
    <Suspense fallback={<div className="admin-table p-6" aria-busy="true" aria-label={t("visitorsLoading")}>{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="my-3 h-10 w-full" />)}</div>}>
      <AdminVisitorsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminVisitorsContent({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireSiteOwner();
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  const requested = Number((await searchParams).page);
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const { visitors, count, currentPage } = await getCachedVisitorRecords(page);

  return (
    <div className="admin-visitors-page">
      <section aria-labelledby="admin-visitors-heading">
        <div className="admin-head">
          <h1 id="admin-visitors-heading">{t("visitorRecords")}</h1>
          <span className="admin-visitors__count">{t("visitorCount", { count })}</span>
        </div>
        <p className="admin-note">{t("visitorRecordsDescription", { months: VISITOR_RECORD_RETENTION_MONTHS })}</p>

        <PruneVisitorRecordsForm />

        <VisitorDeleteFeedback>
        <div className="admin-table" role="region" tabIndex={0} aria-label={t("visitorAccount")}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("visitorAccount")}</TableHead>
                <TableHead>{t("firstLogin")}</TableHead>
                <TableHead>{t("recentLogin")}</TableHead>
                <TableHead>{t("actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visitors.map((visitor) => (
                <TableRow key={visitor.id}>
                  <TableHead scope="row">
                    {visitor.name || t("unnamedVisitor")}
                    <small>{visitor.email}</small>
                  </TableHead>
                  <TableCell>
                    <time dateTime={visitor.firstLoginAt.toISOString()}>
                      {formatTime(visitor.firstLoginAt)}
                    </time>
                  </TableCell>
                  <TableCell>
                    <time dateTime={visitor.lastLoginAt.toISOString()}>
                      {formatTime(visitor.lastLoginAt)}
                    </time>
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" render={<a href={`#visitor-${visitor.id}`} />}>
                      {t("viewRecords")} <ArrowRight size={15} aria-hidden="true" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {visitors.length === 0 && (
            <p className="admin-empty" role="status">{t("noVisitorRecords")}</p>
          )}
        </div>

        {count > 10 && (
          <nav aria-label={t("visitorsPagination")} className="flex items-center gap-3 py-4">
            {currentPage > 1 && <Button render={<Link href={`/admin/visitors?page=${currentPage - 1}`} />} variant="outline">{t("visitorsPrevious")}<VisitorPagePending label={t("visitorsUpdating")} /></Button>}
            <span>{t("visitorsPage", { page: currentPage, total: Math.ceil(count / 10) })}</span>
            {currentPage * 10 < count && <Button render={<Link href={`/admin/visitors?page=${currentPage + 1}`} />} variant="outline">{t("visitorsNext")}<VisitorPagePending label={t("visitorsUpdating")} /></Button>}
          </nav>
        )}

        {visitors.length > 0 && (
          <ul className="admin-visitors__list">
            {visitors.map((visitor) => (
              <li key={visitor.id}>
                <article className="admin-visitor admin-visit-detail" id={`visitor-${visitor.id}`}>
                  <header className="admin-visitor__header">
                    <div>
                      <h2>{visitor.name || t("unnamedVisitor")}</h2>
                      <p className="admin-visitor__email">{visitor.email}</p>
                    </div>
                    <DeleteVisitorForm visitorId={visitor.id} email={visitor.email} />
                  </header>

                  <dl className="admin-visitor__logins">
                    <div>
                      <dt>{t("firstLogin")}</dt>
                      <dd>
                        <time dateTime={visitor.firstLoginAt.toISOString()}>
                          {formatTime(visitor.firstLoginAt)}
                        </time>
                      </dd>
                    </div>
                    <div>
                      <dt>{t("recentLogin")}</dt>
                      <dd>
                        <time dateTime={visitor.lastLoginAt.toISOString()}>
                          {formatTime(visitor.lastLoginAt)}
                        </time>
                      </dd>
                    </div>
                  </dl>

                  <div className="admin-visitor__visits">
                    <section aria-label={t("articleVisits")}>
                      <h3>{t("articleVisits")} <span>{visitor.articleVisits.length}</span></h3>
                      {visitor.articleVisits.length ? (
                        <ul className="admin-list">
                          {visitor.articleVisits.map((visit) => (
                            <li key={visit.id}>
                              <strong>{visit.title || visit.slug || t("unnamedArticle")}</strong>
                              <span>
                                {t("firstVisit")} <time dateTime={visit.firstVisitedAt.toISOString()}>{formatTime(visit.firstVisitedAt)}</time>
                                {" · "}
                                {t("recentVisit")} <time dateTime={visit.lastVisitedAt.toISOString()}>{formatTime(visit.lastVisitedAt)}</time>
                                {" · "}
                                {t("visitCount", { count: visit.visitCount })}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>{t("noArticleVisits")}</p>
                      )}
                    </section>
                    <section aria-label={t("projectVisits")}>
                      <h3>{t("projectVisits")} <span>{visitor.projectVisits.length}</span></h3>
                      {visitor.projectVisits.length ? (
                        <ul className="admin-list">
                          {visitor.projectVisits.map((visit) => (
                            <li key={visit.id}>
                              <strong>{visit.name}</strong>
                              <span>
                                {t("firstVisit")} <time dateTime={visit.firstVisitedAt.toISOString()}>{formatTime(visit.firstVisitedAt)}</time>
                                {" · "}
                                {t("recentVisit")} <time dateTime={visit.lastVisitedAt.toISOString()}>{formatTime(visit.lastVisitedAt)}</time>
                                {" · "}
                                {t("visitCount", { count: visit.visitCount })}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>{t("noProjectVisits")}</p>
                      )}
                    </section>
                  </div>
                </article>
              </li>
            ))}
          </ul>
        )}
        </VisitorDeleteFeedback>
      </section>
    </div>
  );
}
