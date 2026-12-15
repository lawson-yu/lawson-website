import { isSafeMediaKey } from "@/lib/media-url";

export const MAX_IMPORT_IMAGE_BYTES = 10 * 1024 * 1024;

const SUPPORTED_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "avif"]);
const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

export type ImportFileLike = {
  name: string;
  size: number;
  type: string;
  webkitRelativePath?: string;
  relativePath?: string;
};

export type ImportFileEntry<T extends ImportFileLike = File> = {
  relativePath: string;
  name: string;
  size: number;
  type: string;
  file: T;
};

export type RootMarkdownSelection<T extends ImportFileLike = File> =
  | { ok: true; entry: ImportFileEntry<T> }
  | { ok: false; reason: "NO_MARKDOWN_IN_ROOT" };

export type ImportPreflightIssueReason =
  | "missing"
  | "unsupported_format"
  | "file_too_large";

export type ImportPreflightIssue = {
  relativePath: string;
  fileName: string;
  reason: ImportPreflightIssueReason;
};

export type PlannedBodyImage<T extends ImportFileLike = File> = {
  relativePath: string;
  entry: ImportFileEntry<T>;
};

export type ImportLanguage = "zh" | "en";

export type ParsedMarkdownFrontmatter = {
  title: string | null;
  excerpt: string | null;
  slug: string | null;
  language: ImportLanguage | null;
  cover: string | null;
  tags: string[];
};

export type MarkdownFolderImportPlan<T extends ImportFileLike = File> = {
  markdownFileName: string;
  extractedTitle: string | null;
  extractedExcerpt: string | null;
  extractedSlug: string | null;
  extractedLanguage: ImportLanguage | null;
  extractedTags: string[];
  coverCandidate: ImportFileEntry<T> | null;
  coverRemovedFromBodyStart: boolean;
  bodyImagesToUpload: Array<PlannedBodyImage<T>>;
  issues: ImportPreflightIssue[];
  workingBody: string;
};

export type ImportUploadFailure = {
  relativePath: string;
  fileName: string;
  kind: "cover" | "body";
  error: string;
};

export type MarkdownFolderImportResult = {
  markdownFileName: string;
  extractedTitle: string | null;
  extractedExcerpt: string | null;
  extractedSlug: string | null;
  extractedLanguage: ImportLanguage | null;
  extractedTags: string[];
  coverKey: string | null;
  coverUrl: string | null;
  body: string;
  totalUploaded: number;
  failedUploads: ImportUploadFailure[];
  skippedPaths: string[];
};

type ParsedImageMatch = {
  rawMatch: string;
  alt: string;
  rawTarget: string;
  titleSuffix: string;
  startInLine: number;
  endInLine: number;
};

/**
 * 归一化导入文件列表的相对路径，自动剥离浏览器文件夹选择产生的公共顶层目录前缀。
 */
export function normalizeImportFiles<T extends ImportFileLike>(
  files: Iterable<T>,
): Array<ImportFileEntry<T>> {
  const rawItems = Array.from(files).map((file) => {
    const rawPath = (file.relativePath || file.webkitRelativePath || file.name)
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "");
    return {
      rawPath: rawPath || file.name,
      file,
    };
  });

  if (!rawItems.length) return [];

  const firstSegments = rawItems.map((item) => {
    const slashIndex = item.rawPath.indexOf("/");
    return slashIndex > 0 ? item.rawPath.slice(0, slashIndex) : null;
  });

  const sharedRoot =
    firstSegments[0] !== null &&
    firstSegments.every((segment) => segment === firstSegments[0])
      ? firstSegments[0]
      : null;

  return rawItems.map(({ rawPath, file }) => {
    const relativePath = sharedRoot ? rawPath.slice(sharedRoot.length + 1) : rawPath;
    const segments = relativePath.split("/");
    const name = segments[segments.length - 1] || file.name;
    return {
      relativePath,
      name,
      size: file.size,
      type: file.type,
      file,
    };
  });
}

/**
 * 从导入文件集合的根目录挑选主 Markdown 文件。
 */
export function selectRootMarkdownFile<T extends ImportFileLike>(
  entries: ReadonlyArray<ImportFileEntry<T>>,
): RootMarkdownSelection<T> {
  const rootMarkdowns = entries.filter(
    (entry) => !entry.relativePath.includes("/") && /\.md$/i.test(entry.name),
  );

  if (!rootMarkdowns.length) {
    return { ok: false, reason: "NO_MARKDOWN_IN_ROOT" };
  }

  if (rootMarkdowns.length === 1) {
    return { ok: true, entry: rootMarkdowns[0]! };
  }

  const indexFile = rootMarkdowns.find(
    (entry) => entry.name.toLowerCase() === "index.md",
  );
  if (indexFile) {
    return { ok: true, entry: indexFile };
  }

  const sorted = [...rootMarkdowns].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  return { ok: true, entry: sorted[0]! };
}

function isExternalOrSitePath(target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^(?:data|blob|mailto|tel):/i.test(trimmed)) return true;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  if (trimmed.startsWith("media/") && isSafeMediaKey(trimmed)) return true;
  return false;
}

function normalizeRelativeImagePath(rawTarget: string): string | null {
  const trimmed = rawTarget.trim();
  const unwrapped =
    trimmed.startsWith("<") && trimmed.endsWith(">")
      ? trimmed.slice(1, -1).trim()
      : trimmed;

  let decoded = unwrapped;
  try {
    decoded = decodeURIComponent(unwrapped);
  } catch {
    decoded = unwrapped;
  }

  const slashNormalized = decoded.replace(/\\/g, "/");
  const segments: string[] = [];
  for (const part of slashNormalized.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!segments.length) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return segments.length ? segments.join("/") : null;
}

function parseImagesInLine(line: string): ParsedImageMatch[] {
  const matches: ParsedImageMatch[] = [];
  const pattern = /!\[([^\]\r\n]*)\]\((\s*(?:<[^>\r\n]+>|[^\s)"']+)(\s+(?:"[^"]*"|'[^']*'))?\s*)\)/g;
  for (const match of line.matchAll(pattern)) {
    const rawMatch = match[0];
    const alt = match[1] ?? "";
    const inner = match[2] ?? "";
    const titleSuffix = match[3] ?? "";
    const rawTarget = titleSuffix
      ? inner.slice(0, inner.length - titleSuffix.length).trim()
      : inner.trim();
    const startInLine = match.index ?? 0;
    matches.push({
      rawMatch,
      alt,
      rawTarget,
      titleSuffix,
      startInLine,
      endInLine: startInLine + rawMatch.length,
    });
  }
  return matches;
}

function updateFenceState(
  line: string,
  currentFence: { char: "`" | "~"; length: number } | null,
): { nextFence: { char: "`" | "~"; length: number } | null; isFenceLine: boolean } {
  const trimmed = line.trimStart();
  const match = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
  if (!match) {
    return { nextFence: currentFence, isFenceLine: false };
  }

  const marker = match[1]!;
  const char = marker[0] as "`" | "~";
  const length = marker.length;

  if (!currentFence) {
    return { nextFence: { char, length }, isFenceLine: true };
  }

  if (
    currentFence.char === char &&
    length >= currentFence.length &&
    (match[2] ?? "").trim() === ""
  ) {
    return { nextFence: null, isFenceLine: true };
  }

  return { nextFence: currentFence, isFenceLine: false };
}

function isSupportedImageEntry(entry: ImportFileLike): boolean {
  const extMatch = entry.name.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch?.[1];
  if (ext && SUPPORTED_IMAGE_EXTENSIONS.has(ext)) {
    return !entry.type || SUPPORTED_IMAGE_MIME_TYPES.has(entry.type.toLowerCase());
  }
  if (!ext && entry.type) {
    return SUPPORTED_IMAGE_MIME_TYPES.has(entry.type.toLowerCase());
  }
  return false;
}

function validateImageEntry<T extends ImportFileLike>(
  relativePath: string,
  entry: ImportFileEntry<T> | undefined,
): ImportPreflightIssue | null {
  const fileName = entry?.name ?? (relativePath.split("/").pop() || relativePath);
  if (!entry) {
    return { relativePath, fileName, reason: "missing" };
  }
  if (!isSupportedImageEntry(entry)) {
    return { relativePath, fileName, reason: "unsupported_format" };
  }
  if (entry.size > MAX_IMPORT_IMAGE_BYTES) {
    return { relativePath, fileName, reason: "file_too_large" };
  }
  return null;
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeImportLanguage(value: string | null | undefined): ImportLanguage | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "zh" || normalized === "zh-cn" || normalized === "zh-hans") return "zh";
  if (normalized === "en" || normalized === "en-us" || normalized === "en-gb") return "en";
  return null;
}

/**
 * 解析文档顶部的标准 YAML Frontmatter，并剥离 Frontmatter 块返回剩余正文行。
 */
export function parseMarkdownFrontmatter(markdown: string): {
  frontmatter: ParsedMarkdownFrontmatter;
  bodyLines: string[];
} {
  const empty: ParsedMarkdownFrontmatter = {
    title: null,
    excerpt: null,
    slug: null,
    language: null,
    cover: null,
    tags: [],
  };

  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") {
    return { frontmatter: empty, bodyLines: lines };
  }

  let endIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]!.trim() === "---") {
      endIndex = i;
      break;
    }
  }
  if (endIndex === -1) {
    return { frontmatter: empty, bodyLines: lines };
  }

  const parsed: ParsedMarkdownFrontmatter = { ...empty, tags: [] };
  let activeListKey: string | null = null;

  for (let i = 1; i < endIndex; i += 1) {
    const line = lines[i]!;
    if (!line.trim() || line.trimStart().startsWith("#")) continue;

    if (activeListKey === "tags") {
      const listItemMatch = line.match(/^\s*-\s+(.+?)\s*$/);
      if (listItemMatch) {
        const tag = unquoteYamlScalar(listItemMatch[1]!);
        if (tag && !parsed.tags.includes(tag)) parsed.tags.push(tag);
        continue;
      }
      activeListKey = null;
    }

    const kvMatch = line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
    if (!kvMatch) continue;

    const key = kvMatch[1]!.toLowerCase();
    const rawValue = kvMatch[2]!.trim();

    if (key === "tags") {
      if (!rawValue) {
        activeListKey = "tags";
      } else if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
        const inner = rawValue.slice(1, -1);
        for (const item of inner.split(",")) {
          const tag = unquoteYamlScalar(item);
          if (tag && !parsed.tags.includes(tag)) parsed.tags.push(tag);
        }
      } else {
        const tag = unquoteYamlScalar(rawValue);
        if (tag && !parsed.tags.includes(tag)) parsed.tags.push(tag);
      }
      continue;
    }

    const value = unquoteYamlScalar(rawValue);
    if (!value) continue;

    if (key === "title") {
      parsed.title = value;
    } else if (key === "excerpt" || key === "description" || key === "summary") {
      if (!parsed.excerpt) parsed.excerpt = value;
    } else if (key === "slug") {
      parsed.slug = value;
    } else if (key === "language" || key === "bodylanguage" || key === "contentlanguage") {
      parsed.language = normalizeImportLanguage(value);
    } else if (key === "cover" || key === "coverimage") {
      parsed.cover = value;
    }
  }

  return {
    frontmatter: parsed,
    bodyLines: trimLeadingBlankLines(lines.slice(endIndex + 1)),
  };
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateExcerptNaturally(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const sentenceEnd = Math.max(
    slice.lastIndexOf("。"),
    slice.lastIndexOf("！"),
    slice.lastIndexOf("？"),
    slice.lastIndexOf(". "),
    slice.lastIndexOf("! "),
    slice.lastIndexOf("? "),
  );
  if (sentenceEnd >= Math.floor(maxChars * 0.5)) {
    return slice.slice(0, sentenceEnd + 1).trim();
  }
  return `${slice.trimEnd()}…`;
}

/**
 * 从 Markdown 正文提取第一个普通段落作为摘要兜底（跳过标题、图片、引用、代码块与列表）。
 */
export function extractFallbackExcerpt(lines: string[], maxChars = 160): string | null {
  let fence: { char: "`" | "~"; length: number } | null = null;
  const paragraphLines: string[] = [];

  for (const line of lines) {
    const fenceResult = updateFenceState(line, fence);
    fence = fenceResult.nextFence;
    if (fenceResult.isFenceLine || fence) {
      if (paragraphLines.length) break;
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      if (paragraphLines.length) break;
      continue;
    }

    const isBlockSyntax =
      /^#{1,6}\s+/.test(trimmed) ||
      /^>/.test(trimmed) ||
      /^([-*_])(?:\s*\1){2,}$/.test(trimmed) ||
      /^[-*+]\s+/.test(trimmed) ||
      /^\d+\.\s+/.test(trimmed) ||
      /^\|/.test(trimmed) ||
      /^<!--/.test(trimmed) ||
      (/^!\[[^\]]*\]\([^)]*\)$/.test(trimmed));

    if (isBlockSyntax) {
      if (paragraphLines.length) break;
      continue;
    }

    paragraphLines.push(trimmed);
  }

  if (!paragraphLines.length) return null;
  const plain = stripInlineMarkdown(paragraphLines.join(" "));
  if (!plain) return null;
  return truncateExcerptNaturally(plain, maxChars);
}

function trimLeadingBlankLines(lines: string[]): string[] {
  let index = 0;
  while (index < lines.length && lines[index]!.trim() === "") {
    index += 1;
  }
  return lines.slice(index);
}

function extractLeadingTitle(lines: string[]): {
  extractedTitle: string | null;
  remainingLines: string[];
} {
  let firstNonBlank = 0;
  while (firstNonBlank < lines.length && lines[firstNonBlank]!.trim() === "") {
    firstNonBlank += 1;
  }
  if (firstNonBlank >= lines.length) {
    return { extractedTitle: null, remainingLines: lines };
  }

  const headingMatch = lines[firstNonBlank]!.match(/^#\s+(.+?)\s*$/);
  if (!headingMatch) {
    return { extractedTitle: null, remainingLines: lines };
  }

  return {
    extractedTitle: headingMatch[1]!.trim(),
    remainingLines: trimLeadingBlankLines(lines.slice(firstNonBlank + 1)),
  };
}

function collectLocalReferences<T extends ImportFileLike>(
  lines: string[],
  fileMap: Map<string, ImportFileEntry<T>>,
): {
  orderedPaths: string[];
  issues: ImportPreflightIssue[];
  validPaths: Set<string>;
} {
  const orderedPaths: string[] = [];
  const seenPaths = new Set<string>();
  const issues: ImportPreflightIssue[] = [];
  const validPaths = new Set<string>();
  let fence: { char: "`" | "~"; length: number } | null = null;

  for (const line of lines) {
    const fenceResult = updateFenceState(line, fence);
    fence = fenceResult.nextFence;
    if (fenceResult.isFenceLine || fence) continue;

    for (const image of parseImagesInLine(line)) {
      if (isExternalOrSitePath(image.rawTarget)) continue;
      const normalized = normalizeRelativeImagePath(image.rawTarget);
      if (!normalized) {
        const fileName = image.rawTarget.split("/").pop() || image.rawTarget;
        if (!seenPaths.has(image.rawTarget)) {
          seenPaths.add(image.rawTarget);
          issues.push({
            relativePath: image.rawTarget,
            fileName,
            reason: "missing",
          });
        }
        continue;
      }

      if (seenPaths.has(normalized)) continue;
      seenPaths.add(normalized);
      orderedPaths.push(normalized);

      const entry = fileMap.get(normalized);
      const issue = validateImageEntry(normalized, entry);
      if (issue) {
        issues.push(issue);
      } else {
        validPaths.add(normalized);
      }
    }
  }

  return { orderedPaths, issues, validPaths };
}

/**
 * 分析待导入的 Markdown 与文件夹内容，生成预检报告与上传计划。
 */
export function analyzeMarkdownFolderImport<T extends ImportFileLike>({
  markdown,
  markdownFileName,
  files,
  currentTitle,
  currentCover,
  currentExcerpt = "",
  currentSlug = "",
  currentLanguage = "",
}: {
  markdown: string;
  markdownFileName: string;
  files: ReadonlyArray<ImportFileEntry<T>>;
  currentTitle: string;
  currentCover: string;
  currentExcerpt?: string;
  currentSlug?: string;
  currentLanguage?: string;
}): MarkdownFolderImportPlan<T> {
  const fileMap = new Map<string, ImportFileEntry<T>>();
  for (const entry of files) {
    fileMap.set(entry.relativePath, entry);
  }

  const { frontmatter, bodyLines: postFrontmatterLines } = parseMarkdownFrontmatter(markdown);
  let extractedTitle: string | null = null;
  let bodyLines = postFrontmatterLines;

  if (!currentTitle.trim()) {
    if (frontmatter.title) {
      extractedTitle = frontmatter.title;
      const leadingHeading = extractLeadingTitle(bodyLines);
      if (leadingHeading.extractedTitle === frontmatter.title) {
        bodyLines = leadingHeading.remainingLines;
      }
    } else {
      const titleResult = extractLeadingTitle(bodyLines);
      extractedTitle = titleResult.extractedTitle;
      bodyLines = titleResult.remainingLines;
    }
  }

  const initialRefs = collectLocalReferences(bodyLines, fileMap);
  const issues = [...initialRefs.issues];

  let coverCandidate: ImportFileEntry<T> | null = null;
  let coverRemovedFromBodyStart = false;

  if (!currentCover.trim()) {
    if (frontmatter.cover && !isExternalOrSitePath(frontmatter.cover)) {
      const normalizedCover = normalizeRelativeImagePath(frontmatter.cover);
      if (normalizedCover) {
        const coverEntry = fileMap.get(normalizedCover);
        const coverIssue = validateImageEntry(normalizedCover, coverEntry);
        if (coverIssue) {
          if (!issues.some((item) => item.relativePath === coverIssue.relativePath)) {
            issues.push(coverIssue);
          }
        } else if (coverEntry) {
          coverCandidate = coverEntry;
        }
      }
    }

    if (!coverCandidate) {
      const validEntries = initialRefs.orderedPaths
        .filter((path) => initialRefs.validPaths.has(path))
        .map((path) => fileMap.get(path)!)
        .filter(Boolean);

      coverCandidate =
        validEntries.find((entry) => /cover/i.test(entry.name)) ??
        validEntries[0] ??
        null;
    }

    if (coverCandidate) {
      let firstNonBlank = 0;
      while (firstNonBlank < bodyLines.length && bodyLines[firstNonBlank]!.trim() === "") {
        firstNonBlank += 1;
      }
      const firstLine = bodyLines[firstNonBlank];
      if (firstLine) {
        const lineImages = parseImagesInLine(firstLine);
        if (
          lineImages.length === 1 &&
          firstLine.trim() === lineImages[0]!.rawMatch
        ) {
          const firstImagePath = normalizeRelativeImagePath(lineImages[0]!.rawTarget);
          if (firstImagePath === coverCandidate.relativePath) {
            coverRemovedFromBodyStart = true;
            bodyLines = trimLeadingBlankLines(bodyLines.slice(firstNonBlank + 1));
          }
        }
      }
    }
  }

  const extractedExcerpt = currentExcerpt.trim()
    ? null
    : frontmatter.excerpt || extractFallbackExcerpt(bodyLines);
  const extractedSlug = currentSlug.trim() ? null : frontmatter.slug;
  const extractedLanguage = currentLanguage.trim() ? null : frontmatter.language;
  const extractedTags = frontmatter.tags;

  const remainingRefs = collectLocalReferences(bodyLines, fileMap);
  const bodyImagesToUpload: Array<PlannedBodyImage<T>> = [];
  for (const path of remainingRefs.orderedPaths) {
    if (!remainingRefs.validPaths.has(path)) continue;
    const entry = fileMap.get(path);
    if (entry) {
      bodyImagesToUpload.push({ relativePath: path, entry });
    }
  }

  return {
    markdownFileName,
    extractedTitle,
    extractedExcerpt,
    extractedSlug,
    extractedLanguage,
    extractedTags,
    coverCandidate,
    coverRemovedFromBodyStart,
    bodyImagesToUpload,
    issues,
    workingBody: bodyLines.join("\n"),
  };
}

function replaceBodyImagePaths(
  markdown: string,
  uploadedKeys: Map<string, string>,
): string {
  const lines = markdown.split("\n");
  let fence: { char: "`" | "~"; length: number } | null = null;

  const updatedLines = lines.map((line) => {
    const fenceResult = updateFenceState(line, fence);
    fence = fenceResult.nextFence;
    if (fenceResult.isFenceLine || fence) return line;

    const matches = parseImagesInLine(line);
    if (!matches.length) return line;

    let result = "";
    let cursor = 0;
    for (const match of matches) {
      result += line.slice(cursor, match.startInLine);
      const normalized = isExternalOrSitePath(match.rawTarget)
        ? null
        : normalizeRelativeImagePath(match.rawTarget);
      const uploadedKey = normalized ? uploadedKeys.get(normalized) : undefined;
      if (uploadedKey) {
        result += `![${match.alt}](${uploadedKey}${match.titleSuffix})`;
      } else {
        result += match.rawMatch;
      }
      cursor = match.endInLine;
    }
    result += line.slice(cursor);
    return result;
  });

  return updatedLines.join("\n");
}

/**
 * 执行上传计划：按封面与正文类型去重上传，并替换正文中的本地图片路径。
 */
export async function executeMarkdownFolderImport<T extends ImportFileLike>({
  plan,
  skipIssuePaths = false,
  uploadImage,
  onProgress,
}: {
  plan: MarkdownFolderImportPlan<T>;
  skipIssuePaths?: boolean;
  uploadImage: (
    file: T,
    kind: "cover" | "body",
  ) => Promise<{ key: string; url: string }>;
  onProgress?: (completed: number, total: number) => void;
}): Promise<MarkdownFolderImportResult> {
  if (plan.issues.length > 0 && !skipIssuePaths) {
    throw new Error("Preflight issues must be resolved or skipped before import.");
  }

  const total =
    (plan.coverCandidate ? 1 : 0) + plan.bodyImagesToUpload.length;
  let completed = 0;
  let totalUploaded = 0;
  let coverKey: string | null = null;
  let coverUrl: string | null = null;
  const failedUploads: ImportUploadFailure[] = [];
  const uploadedBodyKeys = new Map<string, string>();

  if (plan.coverCandidate) {
    try {
      const uploaded = await uploadImage(plan.coverCandidate.file, "cover");
      coverKey = uploaded.key;
      coverUrl = uploaded.url;
      totalUploaded += 1;
    } catch (error) {
      failedUploads.push({
        relativePath: plan.coverCandidate.relativePath,
        fileName: plan.coverCandidate.name,
        kind: "cover",
        error: error instanceof Error ? error.message : "Upload failed",
      });
    } finally {
      completed += 1;
      onProgress?.(completed, total);
    }
  }

  for (const item of plan.bodyImagesToUpload) {
    try {
      const uploaded = await uploadImage(item.entry.file, "body");
      uploadedBodyKeys.set(item.relativePath, uploaded.key);
      totalUploaded += 1;
    } catch (error) {
      failedUploads.push({
        relativePath: item.relativePath,
        fileName: item.entry.name,
        kind: "body",
        error: error instanceof Error ? error.message : "Upload failed",
      });
    } finally {
      completed += 1;
      onProgress?.(completed, total);
    }
  }

  const body = replaceBodyImagePaths(plan.workingBody, uploadedBodyKeys);

  return {
    markdownFileName: plan.markdownFileName,
    extractedTitle: plan.extractedTitle,
    extractedExcerpt: plan.extractedExcerpt,
    extractedSlug: plan.extractedSlug,
    extractedLanguage: plan.extractedLanguage,
    extractedTags: plan.extractedTags,
    coverKey,
    coverUrl,
    body,
    totalUploaded,
    failedUploads,
    skippedPaths: plan.issues.map((issue) => issue.relativePath),
  };
}
