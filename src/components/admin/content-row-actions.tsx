"use client";

import { useState, useTransition } from "react";
import { Menu } from "@base-ui/react/menu";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { manageContent } from "@/server/actions/manage-content";
import type { AdminContentRow } from "./content-table";

export function ContentRowActions({ row, kind, onDeleted }: { row: AdminContentRow; kind: "articles" | "projects"; onDeleted: () => void }) {
  const t = useTranslations("ContentActions");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [pending, startTransition] = useTransition();
  function run(intent: "withdraw" | "remove" | "delete") {
    setError(false);
    startTransition(async () => {
      const success = await manageContent(kind, row.id, intent).catch(() => false);
      if (!success) { setError(true); setOpen(false); return; }
      setOpen(false);
      if (intent === "delete") onDeleted();
      router.refresh();
    });
  }
  const itemClass = "cursor-pointer rounded-sm px-3 py-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground";
  return <>
    <Menu.Root>
      <Menu.Trigger render={<Button variant="ghost" size="sm" />} disabled={pending}>{t("menu")}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} className="z-50 dark">
          <Menu.Popup className="flex min-w-40 flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
            <Menu.Item className={itemClass} render={<Link href={`/admin/${kind}/${row.id}`} />}>{t("edit")}</Menu.Item>
            {row.status === "PUBLISHED" && <Menu.Item className={itemClass} onClick={() => run("withdraw")}>{t("withdraw")}</Menu.Item>}
            {row.featuredRank !== null && <Menu.Item className={itemClass} onClick={() => run("remove")}>{t("remove")}</Menu.Item>}
            {row.status !== "PUBLISHED" && <Menu.Item className={itemClass} onClick={() => setOpen(true)}>{t("delete")}</Menu.Item>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
    {error && <p role="alert" className="text-sm text-destructive">{t("failed")}</p>}
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent className="dark">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("confirmTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("confirmDescription", { title: row.title })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("cancel")}</AlertDialogCancel>
          <Button variant="destructive" disabled={pending} onClick={() => run("delete")}>{t("confirm")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
