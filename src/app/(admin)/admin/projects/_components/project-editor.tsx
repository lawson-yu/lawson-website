"use client";

import { useActionState, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CoverImageField } from "@/components/admin/media-uploader";
import { MarkdownBodyField } from "@/components/admin/markdown-body-field";
import { useMarkdownFolderImport } from "@/components/admin/markdown-folder-import";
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
  const published = project?.status === "PUBLISHED";
  const frozen = Boolean(project?.firstPublishedAt);
  const [name, setName] = useState(values.name ?? project?.name ?? "");
  const [description, setDescription] = useState(values.description ?? project?.description ?? "");
  const [slug, setSlug] = useState(values.slug ?? project?.slug ?? "");
  const [coverImage, setCoverImage] = useState(values.coverImage ?? project?.coverImage ?? "");
  const [body, setBody] = useState(values.body ?? project?.body ?? "");
  const [languageValue, setLanguageValue] = useState(
    values.contentLanguage ?? project?.contentLanguage ?? "",
  );
  const folderImport = useMarkdownFolderImport({
    scope: "projects",
    getSnapshot: () => ({
      title: name,
      excerpt: description,
      slug,
      slugLocked: frozen,
      cover: coverImage,
      language: languageValue,
      body,
    }),
    onApplyImport: (patch) => {
      if (patch.title !== undefined) setName(patch.title);
      if (patch.excerpt !== undefined) setDescription(patch.excerpt);
      if (patch.slug !== undefined) setSlug(patch.slug);
      if (patch.language !== undefined) setLanguageValue(patch.language);
      if (patch.coverKey !== undefined) setCoverImage(patch.coverKey);
      setBody(patch.body);
    },
    dialogClassName: "dark",
  });
  const {
    confirmation,
    requestConfirmation,
    confirmPendingSubmission,
    cancelConfirmation,
  } = useContentEditorSubmission();

  function handleIntentSubmit(
    event: FormEvent<HTMLFormElement>,
    intent: ContentSubmitIntent,
    title: string,
  ) {
    const decision = resolveContentSubmitConfirmation({
      intent,
      isPublished: published,
      slugIsFixed: frozen,
      currentSlug: slug,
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
        key={saveState.revision}
        action={saveAction}
        onSubmit={(event) => handleIntentSubmit(event, "save", published ? t("saveAndUpdateProject") : t("saveDraft"))}
        className="admin-project-form"
      >
        <input type="hidden" name="id" value={project?.id ?? ""} />
        <label>
          {t("articleTitle")}
          <Input name="name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
        </label>
        <label>
          {t("projectDescription")}
          <Textarea name="description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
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
          <Input name="slug" value={slug} onChange={(event) => setSlug(event.target.value)} readOnly={frozen} autoComplete="off" />
        </label>
        <label>
          {t("externalUrl")}
          <Input name="url" type="url" defaultValue={values.url ?? project?.url ?? ""} placeholder="https://example.com" autoComplete="url" />
          <span className="admin-project-help">{t("externalUrlHelp")}</span>
        </label>
        <CoverImageField
          id="project-cover-image"
          name="coverImage"
          label={t("coverImage")}
          value={coverImage}
          onValueChange={setCoverImage}
          mediaBaseUrl={mediaBaseUrl}
          scope="projects"
        />
        <MarkdownBodyField
          id="project-body"
          name="body"
          label={t("projectBody")}
          scope="projects"
          previewVariant="project"
          value={body}
          onChange={setBody}
          lang={languageValue || "zh"}
          mediaBaseUrl={mediaBaseUrl}
          folderImport={folderImport}
          className="admin-project-form__body-field"
          textareaClassName="admin-project-form__body"
          rows={14}
        />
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
