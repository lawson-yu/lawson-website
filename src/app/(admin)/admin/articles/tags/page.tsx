import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { manageArticleTag } from "@/server/tag-actions";
import { requireSiteOwner } from "@/server/auth";
import { getAdminTagPage } from "@/server/articles";
import { TagDialog } from "./tag-dialog";
import { TagPagination } from "./tag-pagination";
import "../articles-admin.scss";

const resultMessages = {
  created: "tagCreated", renamed: "tagRenamed", removed: "tagRemoved",
  empty: "tagNameRequired", duplicate: "tagDuplicate", missing: "tagMissing", invalid: "invalidOperation",
} as const;

type TagPageProps = { searchParams: Promise<{ result?: string; page?: string }> };

export default function AdminArticleTagsPage({ searchParams }: TagPageProps) {
  return (
    <Suspense fallback={<div className="space-y-4 p-6" aria-busy="true"><Skeleton className="h-8 w-40" />{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>}>
      <AdminArticleTagsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminArticleTagsContent({ searchParams }: TagPageProps) {
  await requireSiteOwner();
  const { result, page: pageParam } = await searchParams;
  const requestedPage = pageParam && /^[1-9]\d*$/.test(pageParam) ? Number(pageParam) : 1;
  const { tags, page, pages } = await getAdminTagPage(Number.isSafeInteger(requestedPage) ? requestedPage : 1);
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  const messageKey = result && Object.hasOwn(resultMessages, result) ? resultMessages[result as keyof typeof resultMessages] : undefined;
  const error = result === "empty" || result === "duplicate" || result === "missing" || result === "invalid";

  return (
    <div className="article-admin tag-admin">
      <section aria-labelledby="admin-tags-heading">
        <div className="admin-head"><h1 id="admin-tags-heading">{t("tagsTitle")}</h1></div>
        <p className="admin-note">{t("tagsDescription")}</p>
        {messageKey && <p className="admin-feedback" data-status={error ? "error" : "success"} role={error ? "alert" : "status"}>{t(messageKey)}</p>}
        <div className="flex justify-end pb-3">
          <TagDialog label={t("addTag")} cancel={t("cancelAction")}>
            <form action={manageArticleTag} className="grid gap-4">
              <input type="hidden" name="intent" value="create" />
              <input type="hidden" name="page" value={page} />
              <label className="grid gap-2">{t("tagName")}<Input name="name" required /></label>
              <Button type="submit">{t("addTag")}</Button>
            </form>
          </TagDialog>
        </div>
        <div className="w-full overflow-auto rounded-lg border" role="region" tabIndex={0} aria-label={t("tagsTitle")}>
          <Table className="w-full text-left text-sm">
            <TableHeader className="border-b"><TableRow><TableHead className="h-10 px-4" scope="col">{t("tagName")}</TableHead><TableHead className="h-10 px-4" scope="col">{t("tagArticleCount")}</TableHead><TableHead className="h-10 px-4" scope="col">{t("actions")}</TableHead></TableRow></TableHeader>
            <TableBody>
              {tags.map((tag) => (
                <TableRow key={tag.id} className="border-b last:border-0 hover:bg-muted/50">
                  <TableHead className="p-4 font-medium" scope="row">{tag.name}</TableHead><TableCell className="p-4">{tag._count.articles}</TableCell>
                  <TableCell className="p-4"><div className="flex flex-wrap gap-2">
                    <TagDialog label={t("renameTag")} title={t("renameTagFor", { name: tag.name })} cancel={t("cancelAction")}>
                      <form action={manageArticleTag} className="grid gap-4">
                        <input type="hidden" name="intent" value="rename" /><input type="hidden" name="id" value={tag.id} /><input type="hidden" name="page" value={page} />
                        <label className="grid gap-2">{t("tagName")}<Input name="name" required defaultValue={tag.name} /></label>
                        <Button type="submit">{t("saveTagName")}</Button>
                      </form>
                    </TagDialog>
                    <TagDialog label={t("removeTag")} title={t("removeTagLabel", { name: tag.name })} cancel={t("cancelAction")} destructive>
                      <form action={manageArticleTag} className="grid gap-4">
                        <input type="hidden" name="intent" value="delete" /><input type="hidden" name="id" value={tag.id} /><input type="hidden" name="page" value={page} />
                        <p>{t("removeTagImpact", { count: tag._count.articles })}</p><Button type="submit" variant="destructive">{t("removeTag")}</Button>
                      </form>
                    </TagDialog>
                  </div></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {tags.length === 0 && <p className="p-6 text-muted-foreground" role="status">{t("noTags")}</p>}
        </div>
        <TagPagination page={page} pages={pages} previous={t("previousPage")} next={t("nextPage")} label={t("tagPagination")} progress={t("updatingList")} pageLabel={t("pageOf", { page, pages })} />
      </section>
    </div>
  );
}
