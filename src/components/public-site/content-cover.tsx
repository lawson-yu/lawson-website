import "server-only";
import { resolveMediaUrl } from "@/lib/media-url";
import { ContentCoverClient, type ContentCoverClientProps } from "./content-cover-client";

type ContentCoverProps = Omit<ContentCoverClientProps, "coverSrc"> & {
  cover: string | null;
};

export function ContentCover({ cover, ...props }: ContentCoverProps) {
  return <ContentCoverClient {...props} coverSrc={resolveMediaUrl(cover)} />;
}
