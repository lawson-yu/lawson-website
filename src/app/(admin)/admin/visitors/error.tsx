"use client";

import { Button } from "@/components/ui/button";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { useTranslations } from "next-intl";

export default function VisitorsError({ retry }: { error: Error; retry: () => void }) {
  return <AdminIntlProvider><VisitorsErrorContent retry={retry} /></AdminIntlProvider>;
}

function VisitorsErrorContent({ retry }: { retry: () => void }) {
  const t = useTranslations("Admin");
  return <div className="admin-table p-6" role="alert"><p>{t("visitorsError")}</p><Button onClick={retry} variant="outline">{t("visitorsRetry")}</Button></div>;
}
