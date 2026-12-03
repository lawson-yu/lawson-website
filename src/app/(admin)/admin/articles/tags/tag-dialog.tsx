"use client";

import { Dialog } from "@base-ui/react/dialog";
import { type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function TagDialog({ label, title, cancel, destructive, children }: {
  label: string;
  title?: string;
  cancel: string;
  destructive?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger render={<Button type="button" size={title ? "sm" : "lg"} className={title ? undefined : "admin-button"} variant={destructive ? "destructive" : title ? "ghost" : "default"} />}>
        {label}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-popover p-6 text-popover-foreground shadow-lg">
          <Dialog.Title className="text-lg font-semibold">{title ?? label}</Dialog.Title>
          {children}
          <Dialog.Close render={<Button type="button" variant="outline" />}>{cancel}</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
