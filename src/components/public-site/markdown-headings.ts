import { unified } from "unified";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";

export type MarkdownHeading = {
  depth: 2 | 3;
  text: string;
  id: string;
  sourceOffset: number;
};

type MarkdownNode = {
  type: string;
  value?: string;
  alt?: string;
  depth?: number;
  children?: MarkdownNode[];
  position?: { start?: { offset?: number } };
};

function headingText(node: MarkdownNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (node.type === "image") return node.alt ?? "";
  if (node.type === "break") return " ";
  return node.children?.map(headingText).join("") ?? "";
}

function slugBase(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "") || "section";
}

export function getMarkdownHeadings(markdown: string): MarkdownHeading[] {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown) as unknown as MarkdownNode;
  const headings: MarkdownHeading[] = [];
  const usedIds = new Set<string>();

  function visit(node: MarkdownNode) {
    if (node.type === "heading" && (node.depth === 2 || node.depth === 3)) {
      const text = headingText(node).trim();
      const base = slugBase(text);
      let id = base;
      let suffix = 0;
      while (usedIds.has(id)) id = `${base}-${++suffix}`;
      usedIds.add(id);
      headings.push({ depth: node.depth, text, id, sourceOffset: node.position?.start?.offset ?? -1 });
    }
    node.children?.forEach(visit);
  }

  visit(tree);
  return headings;
}
