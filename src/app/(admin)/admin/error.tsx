"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function AdminError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useTranslations("Admin");
  return (
    <div role="alert" className="space-y-4">
      <p>{t("loadFailed")}</p>
      <Button onClick={retry}>{t("retry")}</Button>
    </div>
  );
}
