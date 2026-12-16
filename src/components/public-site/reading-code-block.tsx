"use client";

import { Check, Copy } from "lucide-react";
import { isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import "./reading-markdown.scss";

const COPIED_RESET_DELAY_MS = 2000;

type CodeElementProps = {
  className?: string;
  children?: ReactNode;
};

/** 从代码块子节点中提取 Markdown 声明的编程语言名称（如 language-bash -> bash）。 */
export function extractCodeLanguage(children: ReactNode): string | null {
  const nodes = Array.isArray(children) ? children : [children];
  for (const node of nodes) {
    if (!isValidElement<CodeElementProps>(node)) continue;
    const className = node.props?.className;
    if (typeof className !== "string") continue;
    const match = className.match(/(?:^|\s)language-([^\s]+)/i);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

function collectText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return collectText(node.props?.children);
  }
  return "";
}

/** 提取代码块纯文本内容，并移除 Markdown 代码围栏末尾附带的单个换行符。 */
export function extractCodeText(children: ReactNode): string {
  const raw = collectText(children);
  return raw.endsWith("\n") ? raw.slice(0, -1) : raw;
}

/** 代码块复制按钮的界面文案（由调用方通过 next-intl 按界面语言提供）。 */
export type ReadingCodeCopyLabels = {
  copy: string;
  copied: string;
};

const DEFAULT_CODE_COPY_LABELS: ReadingCodeCopyLabels = {
  copy: "复制",
  copied: "已复制",
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 回退到旧式选区复制以兼容非安全上下文
    }
  }

  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();

  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

export function ReadingCodeBlock({
  children,
  copyLabels = DEFAULT_CODE_COPY_LABELS,
  scrollLabel,
}: {
  children?: ReactNode;
  copyLabels?: ReadingCodeCopyLabels;
  scrollLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const language = extractCodeLanguage(children);
  const labels = copyLabels;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    const code = extractCodeText(children);
    const ok = await copyTextToClipboard(code);
    if (!ok) return;

    setCopied(true);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, COPIED_RESET_DELAY_MS);
  }

  return (
    <div className="reading-code-block" data-not-typeset="">
      <div className="reading-code-block__header">
        <span className="reading-code-block__lang">{language ?? ""}</span>
        <button
          type="button"
          className="reading-code-block__copy"
          data-copied={copied ? "true" : undefined}
          onClick={() => void handleCopy()}
          aria-label={copied ? labels.copied : labels.copy}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          <span>{copied ? labels.copied : labels.copy}</span>
        </button>
      </div>
      <pre tabIndex={0} aria-label={scrollLabel}>
        {children}
      </pre>
    </div>
  );
}
