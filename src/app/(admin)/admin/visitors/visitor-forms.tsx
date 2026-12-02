"use client";

import { useTranslations } from "next-intl";
import { createContext, useActionState, useContext, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { VISITOR_RECORD_RETENTION_MONTHS } from "@/lib/visitor-retention";
import {
  deleteVisitorAccountAction,
  pruneExpiredVisitorRecordsAction,
  type VisitorAdminActionState,
} from "@/server/visitor-actions";

const idle: VisitorAdminActionState = { status: "idle" };
const DeleteContext = createContext<{ action: (formData: FormData) => void; pending: boolean } | null>(null);

export function VisitorDeleteFeedback({ children }: { children: ReactNode }) {
  const [state, action, pending] = useActionState(deleteVisitorAccountAction, idle);
  return <DeleteContext.Provider value={{ action, pending }}><Notice state={state} />{children}</DeleteContext.Provider>;
}

function Notice({ state }: { state: VisitorAdminActionState }) {
  if (!state.message) return null;
  return (
    <p className="admin-visitors__notice" role="status" data-status={state.status}>
      {state.message}
    </p>
  );
}

export function PruneVisitorRecordsForm() {
  return (
    <AdminIntlProvider>
      <PruneVisitorRecordsFormContent />
    </AdminIntlProvider>
  );
}

function PruneVisitorRecordsFormContent() {
  const t = useTranslations("Admin");
  const [state, action, pending] = useActionState(pruneExpiredVisitorRecordsAction, idle);
  return (
    <form action={action} data-action="prune-visitor-records" className="admin-visitors__prune">
      <Button type="submit" variant="default" size="lg" className="admin-button admin-button--primary" disabled={pending}>
        {t("pruneVisitorRecords", { months: VISITOR_RECORD_RETENTION_MONTHS })}
      </Button>
      <Notice state={state} />
    </form>
  );
}

export function DeleteVisitorForm({ visitorId, email }: { visitorId: string; email: string }) {
  return (
    <AdminIntlProvider>
      <DeleteVisitorFormContent visitorId={visitorId} email={email} />
    </AdminIntlProvider>
  );
}

function DeleteVisitorFormContent({ visitorId, email }: { visitorId: string; email: string }) {
  const t = useTranslations("Admin");
  const context = useContext(DeleteContext);
  if (!context) throw new Error("缺少访客删除反馈区域");
  const { action, pending } = context;
  return (
    <form action={action} data-action="delete-visitor" className="admin-visitor__delete" id={`delete-visitor-${visitorId}`}>
      <input type="hidden" name="visitorId" value={visitorId} />
      <Sheet>
        <SheetTrigger render={<Button type="button" variant="destructive" size="lg" aria-label={t("deleteVisitorLabel", { email })} disabled={pending} />}>
          {t("deleteVisitor")}
        </SheetTrigger>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{t("deleteVisitor")}</SheetTitle>
            <SheetDescription>{t("confirmDeleteVisitor", { email })}</SheetDescription>
          </SheetHeader>
          <SheetFooter>
            <SheetClose render={<Button type="button" variant="outline" />}>{t("cancelAction")}</SheetClose>
            <Button type="submit" form={`delete-visitor-${visitorId}`} variant="destructive" disabled={pending}>{t("deleteVisitor")}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </form>
  );
}
