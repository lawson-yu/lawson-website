"use client";

import { Button } from "@/components/ui/button";
import messages from "@/messages/zh.json";

export default function TagError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <div className="m-6 rounded-lg border p-6" role="alert"><p>{messages.Admin.tagLoadError}</p><Button className="mt-4" variant="outline" onClick={reset}>{messages.Admin.retryTags}</Button></div>;
}
