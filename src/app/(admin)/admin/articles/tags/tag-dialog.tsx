"use client";

import { useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function TagDialog({ label, title, cancel, destructive, children }: {
  label: string;
  title?: string;
  cancel: string;
  destructive?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  return (
    <>
      <Button type="button" size="sm" variant={destructive ? "destructive" : title ? "ghost" : "default"} onClick={() => dialog.current?.showModal()}>
        {label}
      </Button>
      <dialog ref={dialog} className="tag-admin__dialog" aria-labelledby={heading} onSubmit={() => dialog.current?.close()}>
        <h2 id={heading}>{title ?? label}</h2>
        {children}
        <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>{cancel}</Button>
      </dialog>
    </>
  );
}
