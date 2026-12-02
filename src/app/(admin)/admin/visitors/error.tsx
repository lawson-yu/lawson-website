"use client";

import { Button } from "@/components/ui/button";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { useTranslations } from "next-intl";

export default function VisitorsError({ reset }: { error: Error; reset: () => void }) {
  return <AdminIntlProvider><VisitorsErrorContent reset={reset} /></AdminIntlProvider>;
}

function VisitorsErrorContent({ reset }: { reset: () => void }) {
  const t = useTranslations("Admin");
  return <div className="admin-table p-6" role="alert"><p>{t("visitorsError")}</p><Button onClick={reset} variant="outline">{t("visitorsRetry")}</Button></div>;
}
