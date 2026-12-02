"use client";

import { useState, useTransition } from "react";
import { Menu } from "@base-ui/react/menu";
import { AlertDialog } from "@base-ui/react/alert-dialog";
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
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/70" />
        <AlertDialog.Popup className="dark fixed left-1/2 top-1/2 z-50 w-[min(90vw,32rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 text-foreground shadow-lg">
          <AlertDialog.Title className="text-lg font-semibold">{t("confirmTitle")}</AlertDialog.Title>
          <AlertDialog.Description className="mt-3 text-sm text-muted-foreground">{t("confirmDescription", { title: row.title })}</AlertDialog.Description>
          <div className="mt-6 flex justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" />} disabled={pending}>{t("cancel")}</AlertDialog.Close>
            <Button variant="destructive" disabled={pending} onClick={() => run("delete")}>{t("confirm")}</Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  </>;
}
