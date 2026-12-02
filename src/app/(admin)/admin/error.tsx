"use client";

import messages from "@/messages/zh.json";
import { Button } from "@/components/ui/button";

export default function AdminError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="space-y-4">
      <p>{messages.Admin.loadFailed}</p>
      <Button onClick={reset}>{messages.Admin.retry}</Button>
    </div>
  );
}
