import { ProjectEditorPage } from "../_components/project-editor-page";

export default function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  return <ProjectEditorPage projectId={params} />;
}
