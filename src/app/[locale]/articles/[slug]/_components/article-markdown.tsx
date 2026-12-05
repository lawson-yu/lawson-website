import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { MarkdownImage } from "@/components/public-site/markdown-image";
import { getMarkdownHeadings, type MarkdownHeading } from "@/components/public-site/markdown-headings";

export type ArticleHeading = MarkdownHeading;

export { getMarkdownHeadings as getArticleHeadings };

export function ArticleMarkdown({
  markdown,
  headings,
}: {
  markdown: string;
  headings: ArticleHeading[];
}) {
  function renderHeading(Tag: "h2" | "h3") {
    return function Heading({ children, node }: { children?: ReactNode; node?: { position?: { start?: { offset?: number } } } }) {
      const offset = node?.position?.start?.offset;
      const heading = headings.find((item) => item.sourceOffset === offset);
      return <Tag id={heading?.id} tabIndex={-1}>{children}</Tag>;
    };
  }

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        h2: renderHeading("h2"),
        h3: renderHeading("h3"),
        img: MarkdownImage,
        table: ({ children }) => (
          <div className="typeset-scroll" tabIndex={0}>
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {markdown}
    </ReactMarkdown>
  );
}
