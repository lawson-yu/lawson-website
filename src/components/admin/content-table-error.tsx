"use client";

import { useRouter } from "next/navigation";
import messages from "@/messages/zh.json";
import { Button } from "@/components/ui/button";

export function ContentTableError() {
  const router = useRouter();
  return (
    <div className="admin-table p-6 space-y-4" role="alert">
      <p>{messages.Admin.loadFailed}</p>
      <Button onClick={() => router.refresh()}>{messages.Admin.retry}</Button>
    </div>
  );
}
