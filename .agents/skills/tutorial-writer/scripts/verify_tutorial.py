#!/usr/bin/env python3
"""Deterministic verifier for tutorial-writer Markdown delivery packages.

Usage:
    python3 verify_tutorial.py <tutorial-dir-or-index-md>

Exit codes:
    0: No errors (warnings may still be reported)
    1: One or more errors found
    2: Invalid invocation or missing target
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from urllib.parse import unquote

IMAGE_MD_RE = re.compile(r"!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+\"[^\"]*\")?\s*\)")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
FENCE_RE = re.compile(r"^(`{3,}|~{3,})(.*)$")
ORDERED_LIST_RE = re.compile(r"^\s*\d+\.\s+")
PLACEHOLDER_RE = re.compile(r"^\s*>\s*(\[待补[^\]]*\].*)$")
FRONTMATTER_KEY_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$")
FRONTMATTER_LIST_ITEM_RE = re.compile(r"^\s*-\s+(.+?)\s*$")
VALID_LANGUAGES = {"zh", "en"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
COMMON_CODE_LANGS = {
    "bash", "sh", "zsh", "shell",
    "python", "py",
    "js", "javascript", "ts", "typescript", "tsx", "jsx",
    "json", "yaml", "yml", "toml", "ini", "conf", "nginx",
    "dockerfile", "docker",
    "sql", "html", "css", "scss",
    "markdown", "md", "text", "txt", "plaintext",
    "go", "rust", "java", "c", "cpp", "csharp", "php", "ruby", "swift", "kotlin",
    "graphql", "xml", "diff", "http", "env", "dotenv", "csv",
    "makefile", "powershell", "bat", "cmd",
}


def prev_nonempty_line(lines: list[str], idx: int) -> str | None:
    for i in range(idx - 1, -1, -1):
        if lines[i].strip():
            return lines[i]
    return None


def next_nonempty_line(lines: list[str], idx: int) -> str | None:
    for i in range(idx + 1, len(lines)):
        if lines[i].strip():
            return lines[i]
    return None


def resolve_target(raw_path: str) -> tuple[Path, Path]:
    path = Path(raw_path).expanduser().resolve()
    if path.is_dir():
        return path, path / "index.md"
    if path.is_file():
        return path.parent, path
    raise FileNotFoundError(f"目标路径不存在: {raw_path}")


def is_external_url(target: str) -> bool:
    return bool(re.match(r"^(https?://|data:)", target, re.IGNORECASE))


def strip_quotes(value: str) -> str:
    text = value.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in {"'", '"'}:
        return text[1:-1].strip()
    return text


def parse_frontmatter(
    lines: list[str],
) -> tuple[dict[str, str | list[str]] | None, int, list[str]]:
    """Parse leading YAML frontmatter block if present.

    Returns (data, body_start_index, parse_errors).
    """
    if not lines or lines[0].strip() != "---":
        return None, 0, []

    closing_idx: int | None = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() in {"---", "..."}:
            closing_idx = idx
            break

    if closing_idx is None:
        return None, 0, ["L1: 检测到 Frontmatter 起始标记 `---`，但缺少闭合标记 `---`"]

    data: dict[str, str | list[str]] = {}
    current_list_key: str | None = None
    for raw_line in lines[1:closing_idx]:
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        list_match = FRONTMATTER_LIST_ITEM_RE.match(raw_line)
        if list_match and current_list_key:
            item = strip_quotes(list_match.group(1))
            existing = data.setdefault(current_list_key, [])
            if isinstance(existing, list) and item:
                existing.append(item)
            continue

        key_match = FRONTMATTER_KEY_RE.match(raw_line)
        if not key_match:
            current_list_key = None
            continue

        key = key_match.group(1).strip().lower()
        raw_val = key_match.group(2).strip()
        if not raw_val:
            data[key] = []
            current_list_key = key
        elif raw_val.startswith("[") and raw_val.endswith("]"):
            inner = raw_val[1:-1].strip()
            items = [strip_quotes(part) for part in inner.split(",") if strip_quotes(part)] if inner else []
            data[key] = items
            current_list_key = None
        else:
            data[key] = strip_quotes(raw_val)
            current_list_key = None

    return data, closing_idx + 1, []


def count_readable_chars(text: str) -> int:
    # Strip fenced code blocks for rough prose length
    stripped = re.sub(r"```[\s\S]*?```", "", text)
    return len(re.sub(r"\s+", "", stripped))


def verify_package(tutorial_dir: Path, md_path: Path) -> int:
    errors: list[str] = []
    warnings: list[str] = []
    placeholders: list[tuple[int, str]] = []

    if not md_path.is_file():
        print(f"[ERROR] 缺少入口文件: {md_path}")
        return 1

    content = md_path.read_text(encoding="utf-8")
    if not content.strip():
        print(f"[ERROR] 正文文件为空: {md_path}")
        return 1

    lines = content.splitlines()
    frontmatter, body_start_idx, fm_errors = parse_frontmatter(lines)
    errors.extend(fm_errors)

    referenced_assets: set[Path] = set()
    if frontmatter is None:
        if not fm_errors:
            errors.append("缺少顶部 YAML Frontmatter（需包含 title、excerpt、slug、language 等字段）")
    else:
        for required_key in ("title", "excerpt", "slug"):
            val = frontmatter.get(required_key)
            if not isinstance(val, str) or not val.strip():
                errors.append(f"Frontmatter 缺少必填字段 `{required_key}` 或为空")

        lang_val = frontmatter.get("language")
        if not isinstance(lang_val, str) or lang_val.strip().lower() not in VALID_LANGUAGES:
            errors.append(
                f"Frontmatter 字段 `language` 必须为 `zh` 或 `en`（当前: {lang_val!r}）"
            )

        cover_val = frontmatter.get("cover")
        if isinstance(cover_val, str) and cover_val.strip():
            clean_cover = unquote(cover_val.strip().strip("<>"))
            if is_external_url(clean_cover):
                warnings.append(
                    f"Frontmatter `cover` 使用了外链图片，建议本地化到 ./assets/ ({clean_cover})"
                )
            else:
                if Path(clean_cover).is_absolute():
                    warnings.append(
                        f"Frontmatter `cover` 使用了绝对路径，请改为相对路径 ./assets/... ({clean_cover})"
                    )
                    cover_path = Path(clean_cover)
                else:
                    cover_path = (md_path.parent / clean_cover).resolve()

                if not cover_path.is_file():
                    errors.append(
                        f"Frontmatter `cover` 指向的文件不存在 ({cover_val} -> {cover_path})"
                    )
                else:
                    referenced_assets.add(cover_path)

    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_start_line = 0
    fence_is_unindented = False

    h1_count = 0
    h2_count = 0
    prev_heading_level = 0
    code_block_count = 0
    image_ref_count = 0
    last_image_lineno: int | None = None
    prose_lines_since_image = 0

    for idx in range(body_start_idx, len(lines)):
        line = lines[idx]
        lineno = idx + 1
        fence_match = FENCE_RE.match(line.strip())
        if fence_match:
            marker, info = fence_match.group(1), fence_match.group(2).strip()
            if not in_fence:
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                fence_start_line = lineno
                fence_is_unindented = bool(line) and not line[0].isspace()
                code_block_count += 1
                lang = info.split()[0].lower() if info else ""
                if not lang:
                    warnings.append(f"L{lineno}: 代码块缺少语言标识（如 bash / python / typescript）")
                elif lang == "mermaid":
                    errors.append(
                        f"L{lineno}: 检测到未导出的 mermaid 代码块，请通过 diagram-design 导出为静态 PNG 嵌入"
                    )
                elif lang not in COMMON_CODE_LANGS:
                    warnings.append(
                        f"L{lineno}: 代码块语言 `{lang}` 在知乎/部分博客中可能不支持高亮，建议改用 `conf` / `text` 等通用标识"
                    )
            elif marker[0] == fence_char and len(marker) >= fence_len and not info:
                if fence_is_unindented:
                    prev_line = prev_nonempty_line(lines, fence_start_line - 1)
                    next_line = next_nonempty_line(lines, idx)
                    if (
                        prev_line is not None
                        and next_line is not None
                        and ORDERED_LIST_RE.match(prev_line)
                        and ORDERED_LIST_RE.match(next_line)
                    ):
                        warnings.append(
                            f"L{fence_start_line}: 有序列表中的代码块未缩进，部分 Markdown/知乎渲染器会重置后续编号"
                        )
                in_fence = False
                fence_char = ""
                fence_len = 0
                fence_is_unindented = False
            continue

        if in_fence:
            continue

        # Headings check
        heading_match = HEADING_RE.match(line)
        if heading_match:
            level = len(heading_match.group(1))
            if level == 1:
                h1_count += 1
            elif level == 2:
                h2_count += 1
            if prev_heading_level > 0 and level > prev_heading_level + 1:
                warnings.append(
                    f"L{lineno}: 标题层级跳级（从 H{prev_heading_level} 跳到 H{level}: {heading_match.group(2)}）"
                )
            prev_heading_level = level

        # Placeholder collection
        ph_match = PLACEHOLDER_RE.match(line)
        if ph_match:
            placeholders.append((lineno, ph_match.group(1).strip()))

        # Image references
        images_on_line = IMAGE_MD_RE.findall(line)
        if images_on_line:
            for alt, raw_target in images_on_line:
                if last_image_lineno is not None and prose_lines_since_image < 2:
                    warnings.append(
                        f"L{lineno}: 两张图片间距过近（上一张在 L{last_image_lineno}，间隔有效正文 {prose_lines_since_image} 行），"
                        "建议错开位置或补充过渡说明以提升阅读节奏"
                    )
                last_image_lineno = lineno
                prose_lines_since_image = 0

                image_ref_count += 1
                if not alt.strip():
                    warnings.append(f"L{lineno}: 图片缺少 alt 描述文本 ({raw_target})")

                clean_target = unquote(raw_target.strip("<>"))
                if is_external_url(clean_target):
                    warnings.append(f"L{lineno}: 使用了外链图片，建议本地化到 ./assets/ 以防失效 ({clean_target})")
                    continue

                if Path(clean_target).is_absolute():
                    warnings.append(f"L{lineno}: 使用了绝对路径图片，请改为相对路径 ./assets/... ({clean_target})")
                    target_path = Path(clean_target)
                else:
                    target_path = (md_path.parent / clean_target).resolve()

                if not target_path.is_file():
                    errors.append(f"L{lineno}: 图片引用文件不存在 ({raw_target} -> {target_path})")
                else:
                    referenced_assets.add(target_path)
        elif last_image_lineno is not None and line.strip() and not heading_match:
            prose_lines_since_image += 1

    if in_fence:
        errors.append(f"L{fence_start_line}: 存在未闭合的代码围栏")

    if h1_count == 0:
        errors.append("缺少一级标题（# 文章标题）")
    elif h1_count > 1:
        errors.append(f"存在 {h1_count} 个一级标题，全文应仅保留 1 个 # 标题")

    if h2_count < 2:
        warnings.append(f"二级标题（##）数量为 {h2_count}，建议至少 2 个以便生成清晰目录")

    # Check orphan images in assets/ (ignoring assets/src/)
    assets_dir = tutorial_dir / "assets"
    if assets_dir.is_dir():
        for file_path in sorted(assets_dir.iterdir()):
            if file_path.is_dir():
                continue
            if file_path.suffix.lower() in IMAGE_EXTS:
                resolved = file_path.resolve()
                if resolved not in referenced_assets:
                    warnings.append(f"assets/ 中存在未被正文引用的孤儿图片: {file_path.name}")

    # Summary output
    prose_chars = count_readable_chars("\n".join(lines[body_start_idx:]))
    print(f"=== Tutorial Verification: {tutorial_dir.name} ===")
    print(f"File: {md_path}")
    print(
        f"Stats: prose~{prose_chars} chars | H1={h1_count}, H2={h2_count} | "
        f"images={image_ref_count} | code_blocks={code_block_count} | placeholders={len(placeholders)}"
    )

    if errors:
        print(f"\nErrors ({len(errors)}):")
        for item in errors:
            print(f"  [ERROR] {item}")

    if warnings:
        print(f"\nWarnings ({len(warnings)}):")
        for item in warnings:
            print(f"  [WARN]  {item}")

    if placeholders:
        print(f"\nPlaceholders to fill ({len(placeholders)}):")
        for lineno, text in placeholders:
            print(f"  - L{lineno}: {text}")

    if not errors:
        print("\nResult: PASS (0 errors)")
        return 0
    print(f"\nResult: FAIL ({len(errors)} errors)")
    return 1


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="verify_tutorial.py",
        description="Deterministic verifier for tutorial-writer Markdown delivery packages.",
    )
    parser.add_argument(
        "target",
        help="Path to the tutorial directory or its index.md file.",
    )
    args = parser.parse_args(argv[1:])
    try:
        tutorial_dir, md_path = resolve_target(args.target)
    except FileNotFoundError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 2
    return verify_package(tutorial_dir, md_path)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
