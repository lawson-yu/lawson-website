"use server";

import { requireSiteOwner } from "@/server/auth";
import {
  deleteContent,
  updateFeaturedContentRank,
  withdrawContent,
  type ContentKind,
} from "@/server/content-lifecycle";

export async function manageContent(
  kind: ContentKind,
  id: string,
  intent: "withdraw" | "remove" | "delete",
) {
  await requireSiteOwner();
  if (!["articles", "projects"].includes(kind) || !["withdraw", "remove", "delete"].includes(intent) || !id) {
    return false;
  }
  try {
    if (intent === "withdraw") {
      return (await withdrawContent(kind, id)) === "withdrawn";
    }
    if (intent === "remove") {
      return await updateFeaturedContentRank(kind, id, "remove");
    }
    return await deleteContent(kind, id);
  } catch {
    return false;
  }
}
