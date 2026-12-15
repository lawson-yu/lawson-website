"use client";

import { useActionState, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { Article, Tag } from "@/generated/prisma/client";
import {
  CoverImageField,
  MarkdownFolderImportButton,
  MarkdownImageButton,
  MarkdownPreviewPane,
  useMarkdownFolderImport,
  type CoverImageFieldHandle,
} from "@/components/admin/media-uploader";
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
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const excerptRef = useRef<HTMLTextAreaElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<CoverImageFieldHandle>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [languageValue, setLanguageValue] = useState(values.bodyLanguage ?? article?.bodyLanguage ?? "");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMarkdown, setPreviewMarkdown] = useState("");
  const folderImport = useMarkdownFolderImport({
    scope: "articles",
    titleRef,
    excerptRef,
    slugRef,
    coverRef,
    bodyRef,
    getCurrentLanguage: () => languageValue,
    onApplyLanguage: (lang) => setLanguageValue(lang),
    onApplyTags: (tagNames) => {
      const form = formRef.current;
      if (!form) return;
      const wanted = new Set(tagNames.map((name) => name.trim().toLowerCase()).filter(Boolean));
      const matchedIds = new Set(
        tags.filter((tag) => wanted.has(tag.name.trim().toLowerCase())).map((tag) => tag.id),
      );
      if (!matchedIds.size) return;
      const checkboxes = form.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="tagIds"]');
      checkboxes.forEach((checkbox) => {
        if (matchedIds.has(checkbox.value)) {
          checkbox.checked = true;
        }
      });
    },
    onBodyUpdated: (body) => setPreviewMarkdown(body),
  });
  const [pendingIntent, setPendingIntent] = useState("");
  const {
    confirmation,
    requestConfirmation,
    confirmPendingSubmission,
    cancelConfirmation,
  } = useContentEditorSubmission();

  const messageKind = state.kind ?? "error";
  const selectedTagIds = values.tagIds ?? article?.tags.map(({ id }) => id) ?? [];
  const isPublished = article?.status === "PUBLISHED";
  const isWithdrawn = article?.status === "WITHDRAWN";
  const slugIsFixed = Boolean(article?.firstPublishedAt);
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

    const slugInput = event.currentTarget.elements.namedItem("slug");
    const currentSlug = slugInput instanceof HTMLInputElement ? slugInput.value : undefined;
    const decision = getSubmitConfirmation(submitter.value, currentSlug);

    const label = submitter.textContent?.trim() || t("confirmAction");
    if (!requestConfirmation(event, { decision, title: label, confirmLabel: label, submitter })) {
      return;
    }
    setPendingIntent(submitter.value);
  }

  return (
    <form
      ref={formRef}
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
          ref={titleRef}
          id="article-title"
          name="title"
          autoComplete="off"
          defaultValue={values.title ?? article?.title ?? ""}
        />
      </div>

      <div className="article-editor__field grid gap-1.5">
        <label htmlFor="article-excerpt">{t("articleExcerpt")}</label>
        <Textarea
          ref={excerptRef}
          id="article-excerpt"
          name="excerpt"
          rows={3}
          defaultValue={values.excerpt ?? article?.excerpt ?? ""}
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
                    defaultChecked={selectedTagIds.includes(tag.id)}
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
            ref={slugRef}
            id="article-slug"
            name="slug"
            autoComplete="off"
            readOnly={slugIsFixed}
            aria-describedby="article-slug-help"
            defaultValue={values.slug ?? article?.slug ?? ""}
          />
        </div>
        <p id="article-slug-help">
          {slugIsFixed ? t("slugFixed") : t("slugWarning")}
        </p>
      </div>

      <div className="article-editor__field grid gap-1.5">
        <CoverImageField
          ref={coverRef}
          id="article-cover"
          name="coverImageKey"
          label={t("coverImage")}
          initialValue={values.coverImageKey ?? article?.coverImageKey ?? ""}
          mediaBaseUrl={mediaBaseUrl}
          scope="articles"
        />
      </div>

      <div
        className={[
          "article-editor__field grid gap-1.5",
          folderImport.isDragging && "rounded-lg ring-2 ring-ring ring-offset-2",
        ].filter(Boolean).join(" ")}
        {...folderImport.dragHandlers}
      >
        <div className="article-editor__label-row">
          <label htmlFor="article-body">{t("articleBody")}</label>
          <div className="media-toolbar">
            <MarkdownImageButton
              textareaRef={bodyRef}
              scope="articles"
              disabled={folderImport.importing || previewOpen}
            />
            <MarkdownFolderImportButton
              importing={folderImport.importing}
              progress={folderImport.progress}
              onSelectFiles={folderImport.importFiles}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!previewOpen) {
                  setPreviewMarkdown(bodyRef.current?.value ?? "");
                }
                setPreviewOpen((open) => !open);
              }}
              aria-pressed={previewOpen}
              disabled={folderImport.importing}
            >
              {previewOpen ? t("backToEdit") : t("previewMarkdown")}
            </Button>
          </div>
        </div>
        {folderImport.statusElement}
        <Textarea
          ref={bodyRef}
          id="article-body"
          name="body"
          className="article-editor__body"
          spellCheck={false}
          hidden={previewOpen}
          defaultValue={values.body ?? article?.body ?? ""}
        />
        {previewOpen && (
          <MarkdownPreviewPane
            markdown={previewMarkdown}
            variant="article"
            lang={languageValue || "zh"}
            mediaBaseUrl={mediaBaseUrl}
          />
        )}
        <p className="media-field__help">{t("importDropHint")}</p>
        {folderImport.dialogsElement}
      </div>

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
