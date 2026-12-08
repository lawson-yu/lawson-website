import { rssResponse } from "@/server/rss";

export function GET() {
  return rssResponse("all");
}
