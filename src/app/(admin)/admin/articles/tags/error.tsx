"use client";

import { Button } from "@/components/ui/button";
import messages from "@/messages/zh.json";

export default function TagError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <div className="m-6 rounded-lg border p-6" role="alert"><p>{messages.Admin.tagLoadError}</p><Button className="mt-4" variant="outline" onClick={retry}>{messages.Admin.retryTags}</Button></div>;
}
