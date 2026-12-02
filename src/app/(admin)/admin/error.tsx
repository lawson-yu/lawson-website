"use client";

import messages from "@/messages/zh.json";
import { Button } from "@/components/ui/button";

export default function AdminError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div role="alert" className="space-y-4">
      <p>{messages.Admin.loadFailed}</p>
      <Button onClick={retry}>{messages.Admin.retry}</Button>
    </div>
  );
}
