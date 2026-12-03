"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function TagError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useTranslations("Admin");
  return (
    <div className="m-6 rounded-lg border p-6" role="alert">
      <p>{t("tagLoadError")}</p>
      <Button className="mt-4" variant="outline" onClick={retry}>{t("retryTags")}</Button>
    </div>
  );
}
