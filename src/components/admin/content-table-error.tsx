"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export function ContentTableError() {
  const router = useRouter();
  const t = useTranslations("Admin");
  return (
    <div className="admin-table p-6 space-y-4" role="alert">
      <p>{t("loadFailed")}</p>
      <Button onClick={() => router.refresh()}>{t("retry")}</Button>
    </div>
  );
}
