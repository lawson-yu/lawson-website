"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function TagPagination({ page, pages, previous, next, label, progress, pageLabel }: { page: number; pages: number; previous: string; next: string; label: string; progress: string; pageLabel: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  function go(next: number) {
    startTransition(() => router.push(`/admin/articles/tags?page=${next}`));
  }
  return (
    <nav aria-label={label} className="flex items-center justify-end gap-3 py-4">
      {pending && <span role="status">{progress}</span>}
      <Button variant="outline" size="sm" disabled={page <= 1 || pending} onClick={() => go(page - 1)}>{previous}</Button>
      <span>{pageLabel}</span>
      <Button variant="outline" size="sm" disabled={page >= pages || pending} onClick={() => go(page + 1)}>{next}</Button>
    </nav>
  );
}
