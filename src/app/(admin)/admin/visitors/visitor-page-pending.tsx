"use client";

import { useLinkStatus } from "next/link";

export function VisitorPagePending({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return pending ? <span role="status"> {label}</span> : null;
}
