"use client";

import { useActionState, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  CoverImageField,
  MarkdownFolderImportButton,
  MarkdownImageButton,
  MarkdownPreviewPane,
  useMarkdownFolderImport,
  type CoverImageFieldHandle,
} from "@/components/admin/media-uploader";
import {
  resolveContentSubmitConfirmation,
  type ContentSubmitIntent,
} from "@/components/admin/content-editor-confirmation";
import {
  ContentEditorConfirmDialog,
  useContentEditorSubmission,
} from "@/components/admin/content-editor-submission";
import {
  publishProject,
  saveProject,
  withdrawProject,
  type ProjectActionState,
  type ProjectFormValues,
} from "@/server/content-actions";
import { createInitialContentActionState } from "@/server/content-form";

const initialSaveState: ProjectActionState = createInitialContentActionState<ProjectFormValues>();

export type ProjectEditorData = {
  id: string;
  slug: string;
  name: string;
  description: string;
  type: string;
  cardTarget: "INTERNAL" | "EXTERNAL";
  status: "DRAFT" | "PUBLISHED" | "WITHDRAWN";
  url: string | null;
  coverImage: string | null;
  body: string | null;
  contentLanguage: string | null;
  firstPublishedAt: string | null;
};

const projectTypes = [
  "projectTypeDevelopmentTool",
  "projectTypeOpenSource",
  "projectTypeInterfaceExperiment",
  "projectTypePersonalWebsite",
  "projectTypeExperimental",
  "projectTypeProject",
  "projectTypeOther",
] as const;

export function ProjectEditor({
  project,
  mediaBaseUrl,
}: {
  project?: ProjectEditorData;
  mediaBaseUrl?: string;
}) {
  return (
    <AdminIntlProvider>
      <ProjectEditorForm project={project} mediaBaseUrl={mediaBaseUrl} />
    </AdminIntlProvider>
  );
}

function ProjectEditorForm({
  project,
  mediaBaseUrl,
}: {
  project?: ProjectEditorData;
  mediaBaseUrl?: string;
}) {
  const t = useTranslations("Admin");
  const [saveState, saveAction, saving] = useActionState(saveProject, initialSaveState);
  const [publishState, publishAction, publishing] = useActionState(publishProject, null);
  const [withdrawState, withdrawAction, withdrawing] = useActionState(withdrawProject, null);
  const values = saveState.values;
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<CoverImageFieldHandle>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [languageValue, setLanguageValue] = useState(
    values.contentLanguage ?? project?.contentLanguage ?? "",
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMarkdown, setPreviewMarkdown] = useState("");
  const folderImport = useMarkdownFolderImport({
    scope: "projects",
    titleRef,
    excerptRef: descriptionRef,
    slugRef,
    coverRef,
    bodyRef,
    getCurrentLanguage: () => languageValue,
    onApplyLanguage: (lang) => setLanguageValue(lang),
    onBodyUpdated: (body) => setPreviewMarkdown(body),
    dialogClassName: "dark",
  });
  const {
    confirmation,
    requestConfirmation,
    confirmPendingSubmission,
    cancelConfirmation,
  } = useContentEditorSubmission();

  const published = project?.status === "PUBLISHED";
  const frozen = Boolean(project?.firstPublishedAt);

  function handleIntentSubmit(
    event: FormEvent<HTMLFormElement>,
    intent: ContentSubmitIntent,
    title: string,
  ) {
    const slugInput = formRef.current?.elements.namedItem("slug");
    const currentSlug = slugInput instanceof HTMLInputElement ? slugInput.value : undefined;
    const decision = resolveContentSubmitConfirmation({
      intent,
      isPublished: published,
      slugIsFixed: frozen,
      currentSlug,
      savedSlug: values.slug ?? project?.slug,
      messages: {
        updatePublished: t("projectUpdateConfirmation"),
        firstPublish: (slug) => t("projectFirstPublishConfirmation", { slug }),
        republish: () => t("projectRepublishConfirmation"),
        withdraw: t("projectWithdrawConfirmation"),
      },
    });
    requestConfirmation(event, {
      decision,
      title,
      confirmLabel: t("confirmAction"),
    });
  }

  return (
    <section className="admin-project-editor" aria-label={project ? t("editProjectLabel", { name: project.name }) : t("newProjectLabel")}>
      <form
        ref={formRef}
        key={saveState.revision}
        action={saveAction}
        onSubmit={(event) => handleIntentSubmit(event, "save", published ? t("saveAndUpdateProject") : t("saveDraft"))}
        className="admin-project-form"
      >
        <input type="hidden" name="id" value={project?.id ?? ""} />
        <label>
          {t("articleTitle")}
          <Input ref={titleRef} name="name" defaultValue={values.name ?? project?.name ?? ""} autoComplete="off" />
        </label>
        <label>
          {t("projectDescription")}
          <Textarea ref={descriptionRef} name="description" rows={3} defaultValue={values.description ?? project?.description ?? ""} />
        </label>
        <div className="admin-project-form__pair admin-field-pair">
          <label>
            {t("projectType")}
            <Select name="type" defaultValue={values.type ?? project?.type ?? ""}>
              <SelectTrigger className="w-full" aria-label={t("projectType")}><SelectValue placeholder={t("chooseProjectType")} /></SelectTrigger>
              <SelectContent className="dark">{projectTypes.map((type) => <SelectItem key={type} value={t(type)}>{t(type)}</SelectItem>)}</SelectContent>
            </Select>
          </label>
          <label>
            {t("cardTarget")}
            <Select name="cardTarget" defaultValue={values.cardTarget ?? project?.cardTarget ?? "INTERNAL"} items={{ INTERNAL: t("internalProjectDetails"), EXTERNAL: t("externalPage") }}>
              <SelectTrigger className="w-full" aria-label={t("cardTarget")}><SelectValue /></SelectTrigger>
              <SelectContent className="dark"><SelectItem value="INTERNAL">{t("internalProjectDetails")}</SelectItem><SelectItem value="EXTERNAL">{t("externalPage")}</SelectItem></SelectContent>
            </Select>
          </label>
        </div>
        <label>
          {t("projectSlug")}{frozen && <span className="admin-project-help">{t("slugFixedAfterPublish")}</span>}
          <Input ref={slugRef} name="slug" defaultValue={values.slug ?? project?.slug ?? ""} readOnly={frozen} autoComplete="off" />
        </label>
        <label>
          {t("externalUrl")}
          <Input name="url" type="url" defaultValue={values.url ?? project?.url ?? ""} placeholder="https://example.com" autoComplete="url" />
          <span className="admin-project-help">{t("externalUrlHelp")}</span>
        </label>
        <CoverImageField
          ref={coverRef}
          id="project-cover-image"
          name="coverImage"
          label={t("coverImage")}
          initialValue={values.coverImage ?? project?.coverImage ?? ""}
          mediaBaseUrl={mediaBaseUrl}
          scope="projects"
        />
        <div
          className={[
            "admin-project-form__body-field",
            folderImport.isDragging && "rounded-lg ring-2 ring-ring ring-offset-2",
          ].filter(Boolean).join(" ")}
          {...folderImport.dragHandlers}
        >
          <div className="article-editor__label-row">
            <label htmlFor="project-body">{t("projectBody")}</label>
            <div className="media-toolbar">
              <MarkdownImageButton
                textareaRef={bodyRef}
                scope="projects"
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
            id="project-body"
            className="admin-project-form__body"
            name="body"
            rows={14}
            hidden={previewOpen}
            defaultValue={values.body ?? project?.body ?? ""}
          />
          {previewOpen && (
            <MarkdownPreviewPane
              markdown={previewMarkdown}
              variant="project"
              lang={languageValue || "zh"}
              mediaBaseUrl={mediaBaseUrl}
            />
          )}
          <p className="media-field__help">{t("importDropHint")}</p>
          {folderImport.dialogsElement}
        </div>
        <label>
          {t("bodyLanguage")}
          <Select
            name="contentLanguage"
            value={languageValue}
            onValueChange={(value) => setLanguageValue(value ?? "")}
            items={{ zh: t("simplifiedChinese"), en: t("englishLanguage") }}
          >
            <SelectTrigger className="w-full" aria-label={t("bodyLanguage")}><SelectValue placeholder={t("chooseBodyLanguage")} /></SelectTrigger>
            <SelectContent className="dark"><SelectItem value="zh">{t("simplifiedChinese")}</SelectItem><SelectItem value="en">{t("englishLanguage")}</SelectItem></SelectContent>
          </Select>
        </label>
        <div className="admin-project-form__actions admin-actions">
          <Button
            className="admin-button"
            type="submit"
            variant="default"
            size="lg"
            disabled={saving}
          >
            {saving ? t("saving") : published ? t("saveAndUpdateProject") : t("saveDraft")}
          </Button>
          <p role="status" aria-live="polite" data-kind={saveState.kind}>{saveState.message}</p>
        </div>
      </form>

      {project && !published && (
        <form
          action={publishAction}
          onSubmit={(event) => handleIntentSubmit(event, "publish", frozen ? t("republish") : t("confirmProjectPublish"))}
          className="admin-project-action"
        >
          <input type="hidden" name="id" value={project.id} />
          <Button className="admin-button" type="submit" variant="default" size="lg" disabled={publishing}>
            {publishing ? t("publishing") : frozen ? t("republish") : t("confirmProjectPublish")}
          </Button>
          <p role="status" aria-live="polite" data-kind={publishState?.kind}>{publishState?.message}</p>
        </form>
      )}
      {project && published && (
        <form
          action={withdrawAction}
          onSubmit={(event) => handleIntentSubmit(event, "withdraw", t("withdrawProject"))}
          className="admin-project-action"
        >
          <input type="hidden" name="id" value={project.id} />
          <Button className="admin-button" type="submit" variant="destructive" size="lg" disabled={withdrawing}>
            {withdrawing ? t("withdrawingProject") : t("withdrawProject")}
          </Button>
          <p role="status" aria-live="polite" data-kind={withdrawState?.kind}>{withdrawState?.message}</p>
        </form>
      )}
      <ContentEditorConfirmDialog
        confirmation={confirmation}
        cancelLabel={t("cancelAction")}
        contentClassName="dark"
        onCancel={cancelConfirmation}
        onConfirm={confirmPendingSubmission}
      />
      {frozen && <p className="admin-project-help">{t("firstPublishDate", { date: project?.firstPublishedAt?.slice(0, 10) ?? "" })}</p>}
    </section>
  );
}
