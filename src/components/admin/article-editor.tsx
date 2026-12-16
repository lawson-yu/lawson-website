"use client";

import { useActionState, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { Article, Tag } from "@/generated/prisma/client";
import { CoverImageField } from "@/components/admin/media-uploader";
import { MarkdownBodyField } from "@/components/admin/markdown-body-field";
import { useMarkdownFolderImport } from "@/components/admin/markdown-folder-import";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import {
  resolveContentSubmitConfirmation,
  type ContentSubmitIntent,
} from "@/components/admin/content-editor-confirmation";
import {
  ContentEditorConfirmDialog,
  useContentEditorSubmission,
} from "@/components/admin/content-editor-submission";
import {
  saveArticle,
  type ArticleActionState,
  type ArticleFormValues,
} from "@/server/content-actions";
import { createInitialContentActionState } from "@/server/content-form";

const initialState: ArticleActionState = createInitialContentActionState<ArticleFormValues>();

type ArticleEditorData = Pick<Article, "id" | "title" | "excerpt" | "bodyLanguage" | "body" | "slug" | "coverImageKey" | "status" | "firstPublishedAt" | "featuredRank"> & {
  tags: Array<Pick<Tag, "id" | "name">>;
};

type ArticleEditorProps = {
  article?: ArticleEditorData;
  tags: Array<Pick<Tag, "id" | "name">>;
  mediaBaseUrl?: string;
};

function isArticleSubmitIntent(value: string): value is ContentSubmitIntent {
  return value === "save" || value === "publish" || value === "withdraw";
}

export function ArticleEditor(props: ArticleEditorProps) {
  return (
    <AdminIntlProvider>
      <ArticleEditorForm {...props} />
    </AdminIntlProvider>
  );
}

function ArticleEditorForm({ article, tags, mediaBaseUrl }: ArticleEditorProps) {
  const [state, action, pending] = useActionState(saveArticle, initialState);
  const t = useTranslations("Admin");
  const values = state.values;
  const slugIsFixed = Boolean(article?.firstPublishedAt);
  const [title, setTitle] = useState(values.title ?? article?.title ?? "");
  const [excerpt, setExcerpt] = useState(values.excerpt ?? article?.excerpt ?? "");
  const [slug, setSlug] = useState(values.slug ?? article?.slug ?? "");
  const [coverImage, setCoverImage] = useState(values.coverImageKey ?? article?.coverImageKey ?? "");
  const [body, setBody] = useState(values.body ?? article?.body ?? "");
  const [languageValue, setLanguageValue] = useState(values.bodyLanguage ?? article?.bodyLanguage ?? "");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>(
    () => values.tagIds ?? article?.tags.map(({ id }) => id) ?? [],
  );
  const folderImport = useMarkdownFolderImport({
    scope: "articles",
    getSnapshot: () => ({
      title,
      excerpt,
      slug,
      slugLocked: slugIsFixed,
      cover: coverImage,
      language: languageValue,
      body,
    }),
    onApplyImport: (patch) => {
      if (patch.title !== undefined) setTitle(patch.title);
      if (patch.excerpt !== undefined) setExcerpt(patch.excerpt);
      if (patch.slug !== undefined) setSlug(patch.slug);
      if (patch.language !== undefined) setLanguageValue(patch.language);
      if (patch.coverKey !== undefined) setCoverImage(patch.coverKey);
      if (patch.tags?.length) {
        const wanted = new Set(patch.tags.map((name) => name.trim().toLowerCase()).filter(Boolean));
        const matchedIds = tags
          .filter((tag) => wanted.has(tag.name.trim().toLowerCase()))
          .map((tag) => tag.id);
        if (matchedIds.length > 0) {
          setSelectedTagIds((prev) => Array.from(new Set([...prev, ...matchedIds])));
        }
      }
      setBody(patch.body);
    },
  });
  const [pendingIntent, setPendingIntent] = useState("");
  const {
    confirmation,
    requestConfirmation,
    confirmPendingSubmission,
    cancelConfirmation,
  } = useContentEditorSubmission();

  const messageKind = state.kind ?? "error";
  const isPublished = article?.status === "PUBLISHED";
  const isWithdrawn = article?.status === "WITHDRAWN";
  const confirmationMessages = {
    updatePublished: t("publishedArticleConfirmation"),
    firstPublish: (slug: string) => t("confirmFirstPublish", { slug }),
    republish: (slug: string) => t("confirmRepublish", { slug }),
    withdraw: t("withdrawArticleConfirmation"),
  };

  function getSubmitConfirmation(intent: "save" | "publish" | "withdraw", currentSlug?: string) {
    return resolveContentSubmitConfirmation({
      intent,
      isPublished,
      slugIsFixed,
      currentSlug,
      savedSlug: values.slug ?? article?.slug,
      messages: confirmationMessages,
    });
  }

  function getSubmitConfirmationMessage(intent: "save" | "publish" | "withdraw") {
    const decision = getSubmitConfirmation(intent);
    return decision.required ? decision.message : undefined;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement)) return;
    if (!isArticleSubmitIntent(submitter.value)) {
      setPendingIntent(submitter.value);
      return;
    }

    const decision = getSubmitConfirmation(submitter.value, slug);

    const label = submitter.textContent?.trim() || t("confirmAction");
    if (!requestConfirmation(event, { decision, title: label, confirmLabel: label, submitter })) {
      return;
    }
    setPendingIntent(submitter.value);
  }

  return (
    <form
      key={state.revision}
      className="article-editor"
      action={action}
      onSubmit={handleSubmit}
    >
      {article && <input type="hidden" name="articleId" value={article.id} />}

      {state.message && (
        <div
          className="article-editor__message"
          data-kind={messageKind}
          role={messageKind === "success" ? "status" : "alert"}
        >
          <p>{state.message}</p>
          {state.missing && (
            <ul>{state.missing.map((field) => <li key={field}>{field}</li>)}</ul>
          )}
        </div>
      )}

      <div className="article-editor__field grid gap-1.5">
        <label htmlFor="article-title">{t("articleTitle")}</label>
        <Input
          id="article-title"
          name="title"
          autoComplete="off"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>

      <div className="article-editor__field grid gap-1.5">
        <label htmlFor="article-excerpt">{t("articleExcerpt")}</label>
        <Textarea
          id="article-excerpt"
          name="excerpt"
          rows={3}
          value={excerpt}
          onChange={(event) => setExcerpt(event.target.value)}
        />
      </div>

      <div className="article-editor__field article-editor__field--tags">
        <fieldset className="article-editor__tags min-w-0 rounded-xl border border-border p-4">
          <legend>{t("articleTags")}</legend>
          {tags.length ? (
            <div className="article-editor__tag-options">
              {tags.map((tag) => (
                <label className="article-editor__tag-option" key={tag.id}>
                  <input
                    type="checkbox"
                    name="tagIds"
                    value={tag.id}
                    checked={selectedTagIds.includes(tag.id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelectedTagIds((prev) =>
                        checked
                          ? prev.includes(tag.id)
                            ? prev
                            : [...prev, tag.id]
                          : prev.filter((id) => id !== tag.id),
                      );
                    }}
                  />
                  {tag.name}
                </label>
              ))}
            </div>
          ) : (
            <p>{t("noArticleTags")}<Link href="/admin/articles/tags">{t("createArticleTag")}</Link>{t("articleTagsSuffix")}</p>
          )}
        </fieldset>
      </div>

      <div className="article-editor__field article-editor__field--compact">
        <label htmlFor="article-language">{t("bodyLanguage")}</label>
        <Select
          name="bodyLanguage"
          items={{ zh: t("simplifiedChinese"), en: t("englishLanguage") }}
          value={languageValue}
          onValueChange={(value) => setLanguageValue(value ?? "")}
        >
          <SelectTrigger id="article-language" className="w-full min-h-11">
            <SelectValue placeholder={t("chooseValue")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="zh">{t("simplifiedChinese")}</SelectItem>
            <SelectItem value="en">{t("englishLanguage")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="article-editor__field article-editor__field--compact">
        <label htmlFor="article-slug">{t("articleSlug")}</label>
        <div className="article-editor__slug">
          <span aria-hidden="true">/articles/</span>
          <Input
            id="article-slug"
            name="slug"
            autoComplete="off"
            readOnly={slugIsFixed}
            aria-describedby="article-slug-help"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
          />
        </div>
        <p id="article-slug-help">
          {slugIsFixed ? t("slugFixed") : t("slugWarning")}
        </p>
      </div>

      <div className="article-editor__field grid gap-1.5">
        <CoverImageField
          id="article-cover"
          name="coverImageKey"
          label={t("coverImage")}
          value={coverImage}
          onValueChange={setCoverImage}
          mediaBaseUrl={mediaBaseUrl}
          scope="articles"
        />
      </div>

      <MarkdownBodyField
        id="article-body"
        name="body"
        label={t("articleBody")}
        scope="articles"
        previewVariant="article"
        value={body}
        onChange={setBody}
        lang={languageValue || "zh"}
        mediaBaseUrl={mediaBaseUrl}
        folderImport={folderImport}
        className="article-editor__field grid gap-1.5"
        textareaClassName="article-editor__body"
        spellCheck={false}
      />

      <div className="article-editor__actions flex flex-wrap items-center gap-2 pt-1">
        {pending && <span role="status" aria-live="polite">{pendingIntent === "publish" ? (isWithdrawn ? t("republish") : t("publishArticle")) : pendingIntent === "withdraw" ? t("withdrawArticle") : t("saving")}…</span>}
        <Button
          type="submit"
          name="intent"
          value="save"
          variant="outline"
          size="lg"
          className="admin-button"
          data-confirm={getSubmitConfirmationMessage("save")}
          disabled={pending}
        >
          {pending ? t("saving") : isPublished ? t("saveAndPublish") : t("saveDraft")}
        </Button>
        {!isPublished && (
          <Button
            className="article-editor__publish admin-button"
            type="submit"
            name="intent"
            value="publish"
            variant="default"
            size="lg"
            data-confirm={getSubmitConfirmationMessage("publish")}
            disabled={pending}
          >
            {isWithdrawn ? t("republish") : t("publishArticle")}
          </Button>
        )}
        {isPublished && (
          <Button
            className="article-editor__withdraw admin-button"
            type="submit"
            name="intent"
            value="withdraw"
            variant="destructive"
            size="lg"
            data-confirm={getSubmitConfirmationMessage("withdraw")}
            disabled={pending}
          >
            {t("withdrawArticle")}
          </Button>
        )}
      </div>
      <ContentEditorConfirmDialog
        confirmation={confirmation}
        cancelLabel={t("cancelAction")}
        onCancel={cancelConfirmation}
        onConfirm={confirmPendingSubmission}
      />
    </form>
  );
}
