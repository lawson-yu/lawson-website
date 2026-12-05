"use client";

import { useActionState, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { CoverImageField, MarkdownImageButton } from "@/components/admin/media-uploader";
import {
  publishProject,
  saveProject,
  withdrawProject,
} from "@/server/actions/projects";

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

export function ProjectEditor({ project }: { project?: ProjectEditorData }) {
  return (
    <AdminIntlProvider>
      <ProjectEditorForm project={project} />
    </AdminIntlProvider>
  );
}

function ProjectEditorForm({ project }: { project?: ProjectEditorData }) {
  const t = useTranslations("Admin");
  const [saveState, saveAction, saving] = useActionState(saveProject, null);
  const [publishState, publishAction, publishing] = useActionState(publishProject, null);
  const [withdrawState, withdrawAction, withdrawing] = useActionState(withdrawProject, null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const published = project?.status === "PUBLISHED";
  const frozen = Boolean(project?.firstPublishedAt);

  const [confirmation, setConfirmation] = useState<{ message: string; form: HTMLFormElement } | null>(null);
  const confirmed = useRef(false);

  function confirm(event: FormEvent<HTMLFormElement>, message: string) {
    if (confirmed.current) {
      confirmed.current = false;
      return;
    }
    event.preventDefault();
    setConfirmation({ message, form: event.currentTarget });
  }

  return (
    <section className="admin-project-editor" aria-label={project ? t("editProjectLabel", { name: project.name }) : t("newProjectLabel")}>
      <form
        action={saveAction}
        onSubmit={(event) => { if (published) confirm(event, t("projectUpdateConfirmation")); }}
        // 校验失败也会触发 React 的表单重置，保留输入以便就地修改。
        onReset={(event) => { if (saveState?.kind === "error") event.preventDefault(); }}
        className="admin-project-form"
      >
        <input type="hidden" name="id" value={project?.id ?? ""} />
        <label>
          {t("articleTitle")}
          <Input name="name" defaultValue={project?.name ?? ""} autoComplete="off" />
        </label>
        <label>
          {t("projectDescription")}
          <Textarea name="description" rows={3} defaultValue={project?.description ?? ""} />
        </label>
        <div className="admin-project-form__pair admin-field-pair">
          <label>
            {t("projectType")}
            <Select name="type" defaultValue={project?.type ?? ""}>
              <SelectTrigger className="w-full" aria-label={t("projectType")}><SelectValue placeholder={t("chooseProjectType")} /></SelectTrigger>
              <SelectContent className="dark">{projectTypes.map((type) => <SelectItem key={type} value={t(type)}>{t(type)}</SelectItem>)}</SelectContent>
            </Select>
          </label>
          <label>
            {t("cardTarget")}
            <Select name="cardTarget" defaultValue={project?.cardTarget ?? "INTERNAL"} items={{ INTERNAL: t("internalProjectDetails"), EXTERNAL: t("externalPage") }}>
              <SelectTrigger className="w-full" aria-label={t("cardTarget")}><SelectValue /></SelectTrigger>
              <SelectContent className="dark"><SelectItem value="INTERNAL">{t("internalProjectDetails")}</SelectItem><SelectItem value="EXTERNAL">{t("externalPage")}</SelectItem></SelectContent>
            </Select>
          </label>
        </div>
        <label>
          {t("projectSlug")}{frozen && <span className="admin-project-help">{t("slugFixedAfterPublish")}</span>}
          <Input name="slug" defaultValue={project?.slug ?? ""} readOnly={frozen} autoComplete="off" />
        </label>
        <label>
          {t("externalUrl")}
          <Input name="url" type="url" defaultValue={project?.url ?? ""} placeholder="https://example.com" autoComplete="url" />
          <span className="admin-project-help">{t("externalUrlHelp")}</span>
        </label>
        <CoverImageField
          id="project-cover-image"
          name="coverImage"
          label={t("coverImage")}
          initialValue={project?.coverImage ?? ""}
        />
        <div className="admin-project-form__body-field">
          <div className="article-editor__label-row">
            <label htmlFor="project-body">{t("projectBody")}</label>
            <MarkdownImageButton textareaRef={bodyRef} />
          </div>
          <Textarea
            ref={bodyRef}
            id="project-body"
            className="admin-project-form__body"
            name="body"
            rows={14}
            defaultValue={project?.body ?? ""}
          />
        </div>
        <label>
          {t("bodyLanguage")}
          <Select name="contentLanguage" defaultValue={project?.contentLanguage ?? ""} items={{ zh: t("simplifiedChinese"), en: t("englishLanguage") }}>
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
          <p role="status" aria-live="polite" data-kind={saveState?.kind}>{saveState?.message}</p>
        </div>
      </form>

      {project && !published && (
        <form action={publishAction} onSubmit={(event) => confirm(event, frozen ? t("projectRepublishConfirmation") : t("projectFirstPublishConfirmation", { slug: project?.slug ?? "" }))} className="admin-project-action">
          <input type="hidden" name="id" value={project.id} />
          <Button className="admin-button" type="submit" variant="default" size="lg" disabled={publishing}>
            {publishing ? t("publishing") : frozen ? t("republish") : t("confirmProjectPublish")}
          </Button>
          <p role="status" aria-live="polite" data-kind={publishState?.kind}>{publishState?.message}</p>
        </form>
      )}
      {project && published && (
        <form action={withdrawAction} onSubmit={(event) => confirm(event, t("projectWithdrawConfirmation"))} className="admin-project-action">
          <input type="hidden" name="id" value={project.id} />
          <Button className="admin-button" type="submit" variant="destructive" size="lg" disabled={withdrawing}>
            {withdrawing ? t("withdrawingProject") : t("withdrawProject")}
          </Button>
          <p role="status" aria-live="polite" data-kind={withdrawState?.kind}>{withdrawState?.message}</p>
        </form>
      )}
      <AlertDialog open={Boolean(confirmation)} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
        <AlertDialogContent className="dark">
          <AlertDialogHeader><AlertDialogTitle>{confirmation?.message}</AlertDialogTitle></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancelAction")}</AlertDialogCancel>
            <AlertDialogAction type="button" onClick={() => { const form = confirmation?.form; setConfirmation(null); if (form) { confirmed.current = true; form.requestSubmit(); } }}>{t("confirmAction")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {frozen && <p className="admin-project-help">{t("firstPublishDate", { date: project?.firstPublishedAt?.slice(0, 10) ?? "" })}</p>}
    </section>
  );
}
