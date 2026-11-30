import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { AdminShell } from "@/components/admin/admin-shell";
import { manageArticleTag } from "@/server/tag-actions";
import { requireSiteOwner } from "@/server/auth";
import { getAdminTags } from "@/server/articles";
import { TagDialog } from "./tag-dialog";
import "../articles-admin.css";

const resultMessages = {
  created: "tagCreated",
  renamed: "tagRenamed",
  removed: "tagRemoved",
  empty: "tagNameRequired",
  duplicate: "tagDuplicate",
  missing: "tagMissing",
  invalid: "invalidOperation",
} as const;

type TagPageProps = {
  searchParams: Promise<{ result?: string }>;
};

export default function AdminArticleTagsPage({ searchParams }: TagPageProps) {
  return (
    <Suspense fallback={<main className="admin-page" aria-busy="true" />}>
      <AdminArticleTagsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminArticleTagsContent({ searchParams }: TagPageProps) {
  const session = await requireSiteOwner();
  const [{ result }, tags] = await Promise.all([searchParams, getAdminTags()]);
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  const messageKey = result && Object.hasOwn(resultMessages, result)
    ? resultMessages[result as keyof typeof resultMessages]
    : undefined;
  const message = messageKey ? t(messageKey) : undefined;
  const error = result === "empty" || result === "duplicate" || result === "missing" || result === "invalid";

  return (
    <AdminShell activeSection="tags" userEmail={session.user.email} pageClassName="article-admin tag-admin">
      <section aria-labelledby="admin-tags-heading">
        <div className="admin-head">
          <h1 id="admin-tags-heading">{t("tagsTitle")}</h1>
          <TagDialog label={t("addTag")} cancel={t("cancelAction")}>
            <form action={manageArticleTag}>
              <input type="hidden" name="intent" value="create" />
              <label className="tag-admin__field">
                {t("tagName")}
                <input name="name" required />
              </label>
              <Button type="submit">{t("addTag")}</Button>
            </form>
          </TagDialog>
        </div>
        <p className="admin-note">{t("tagsDescription")}</p>
        {message && (
          <p className="admin-feedback" data-status={error ? "error" : "success"} role={error ? "alert" : "status"}>
            {message}
          </p>
        )}
        <div className="admin-table" role="region" tabIndex={0} aria-label={t("tagsTitle")}>
          <table>
            <thead>
              <tr><th scope="col">{t("tagName")}</th><th scope="col">{t("tagArticleCount")}</th><th scope="col">{t("actions")}</th></tr>
            </thead>
            <tbody>
              {tags.map((tag) => (
                <tr key={tag.id}>
                  <th scope="row">{tag.name}</th>
                  <td>{tag._count.articles}</td>
                  <td>
                    <div className="admin-content-actions">
                      <TagDialog label={t("renameTag")} title={t("renameTagFor", { name: tag.name })} cancel={t("cancelAction")}>
                        <form action={manageArticleTag}>
                          <input type="hidden" name="intent" value="rename" />
                          <input type="hidden" name="id" value={tag.id} />
                          <label className="tag-admin__field">
                            {t("tagName")}
                            <input name="name" required defaultValue={tag.name} />
                          </label>
                          <Button type="submit">{t("saveTagName")}</Button>
                        </form>
                      </TagDialog>
                      <TagDialog label={t("removeTag")} title={t("removeTagLabel", { name: tag.name })} cancel={t("cancelAction")} destructive>
                        <form action={manageArticleTag}>
                          <input type="hidden" name="intent" value="delete" />
                          <input type="hidden" name="id" value={tag.id} />
                          <p>{t("removeTagImpact", { count: tag._count.articles })}</p>
                          <Button type="submit" variant="destructive">{t("removeTag")}</Button>
                        </form>
                      </TagDialog>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {tags.length === 0 && <p className="admin-empty" role="status">{t("noTags")}</p>}
        </div>
      </section>
    </AdminShell>
  );
}
