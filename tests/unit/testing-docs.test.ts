import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, test } from "vitest";

const root = resolve(import.meta.dirname, "../..");

function readRepoFile(relativePath: string): string {
  return readFileSync(join(root, relativePath), "utf8");
}

function extractMarkdownLinks(markdown: string): string[] {
  const links: string[] = [];
  const pattern = /\[[^\]]+\]\(([^)]+)\)/g;
  for (const match of markdown.matchAll(pattern)) {
    const rawTarget = match[1]?.trim();
    if (!rawTarget) continue;
    if (
      rawTarget.startsWith("http://") ||
      rawTarget.startsWith("https://") ||
      rawTarget.startsWith("#") ||
      rawTarget.startsWith("mailto:")
    ) {
      continue;
    }
    links.push(rawTarget.split("#")[0]);
  }
  return links;
}

function parseFrontmatter(content: string): Record<string, string> {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    throw new Error("Skill 文档缺少 YAML frontmatter");
  }
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) continue;
    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (key) fields[key] = value;
  }
  return fields;
}

describe("测试规范文档、Agent Skill 与入口指针一致性", () => {
  test("AGENTS.md 包含测试入口指针且所有相对引用路径有效", () => {
    const agentsDoc = readRepoFile("AGENTS.md");
    expect(agentsDoc).toMatch(/^###\s+Testing$/m);
    expect(agentsDoc).toContain(".agents/skills/testing/SKILL.md");
    expect(agentsDoc).not.toContain("迁移路线");

    const links = extractMarkdownLinks(agentsDoc);
    expect(links.length).toBeGreaterThan(0);
    for (const target of links) {
      const resolved = resolve(root, target);
      expect(existsSync(resolved), `AGENTS.md 中的引用路径不存在：${target}`).toBe(true);
    }
  });

  test(".agents/skills/testing/SKILL.md 符合 Skill 结构规范并覆盖核心章节与有效引用", () => {
    const skillPath = ".agents/skills/testing/SKILL.md";
    expect(existsSync(join(root, skillPath))).toBe(true);

    const skillContent = readRepoFile(skillPath);
    const frontmatter = parseFrontmatter(skillContent);
    expect(frontmatter.name).toBe("testing");
    expect(frontmatter.description?.length).toBeGreaterThan(10);
    expect(frontmatter["disable-model-invocation"]).toBeUndefined();

    expect(skillContent).toMatch(/四层|测试分层|测试边界/);
    expect(skillContent).toMatch(/改动范围|映射矩阵/);
    expect(skillContent).toMatch(/补测试|回归测试/);
    expect(skillContent).toMatch(/编写模板|新测试编写模板/);
    expect(skillContent).toMatch(/组件单测禁区|禁区/);
    expect(skillContent).toMatch(/排障/);

    for (const script of ["pnpm check", "pnpm test", "pnpm test:e2e", "pnpm test:all", "pnpm test:public-fixture"]) {
      expect(skillContent).toContain(script);
    }
    expect(skillContent).toContain("WebKit");
    expect(skillContent).toContain("pnpm exec playwright install chromium webkit");
    expect(skillContent).not.toMatch(/test:legacy|public-site\.http|public-cloud\.http|tests\/\*\.mjs|过渡期/);

    const skillDir = dirname(join(root, skillPath));
    for (const target of extractMarkdownLinks(skillContent)) {
      const resolved = resolve(skillDir, target);
      expect(existsSync(resolved), `${skillPath} 中的引用路径不存在：${target}`).toBe(true);
    }
  });

  test("docs/testing.md 存在且已收口为纯 Vitest 与 @playwright/test 最终测试策略", () => {
    const strategyPath = "docs/testing.md";
    expect(existsSync(join(root, strategyPath))).toBe(true);

    const strategyContent = readRepoFile(strategyPath);
    expect(strategyContent).toContain("0008-testing-architecture-and-ci-tiers.md");
    for (const script of ["pnpm check", "pnpm test", "pnpm test:e2e", "pnpm test:all", "pnpm test:public-fixture"]) {
      expect(strategyContent).toContain(script);
    }
    expect(strategyContent).not.toMatch(/test:legacy|public-site\.http|public-cloud\.http|public-http-suites|register-paths|tests\/\*\.mjs|过渡期|双轨共存/);

    const strategyDir = dirname(join(root, strategyPath));
    for (const target of extractMarkdownLinks(strategyContent)) {
      const resolved = resolve(strategyDir, target);
      expect(existsSync(resolved), `${strategyPath} 中的引用路径不存在：${target}`).toBe(true);
    }
  });

  test("README.md 中的测试命令与 package.json 保持同步且无旧栈引用", () => {
    const pkg = JSON.parse(readRepoFile("package.json")) as { scripts: Record<string, string> };
    const readme = readRepoFile("README.md");

    expect(pkg.scripts["test:legacy"]).toBeUndefined();
    expect(readme).not.toContain("pnpm test:smoke");
    expect(readme).not.toMatch(/test:legacy|过渡期/);
    for (const scriptName of ["check", "test", "test:e2e", "test:all", "test:public-fixture"]) {
      expect(pkg.scripts[scriptName]).toBeDefined();
      expect(readme).toContain(`pnpm ${scriptName}`);
    }
    expect(readme).toContain("WebKit");
    expect(readme).toContain("pnpm exec playwright install chromium webkit");

    for (const target of extractMarkdownLinks(readme)) {
      const resolved = resolve(root, target);
      expect(existsSync(resolved), `README.md 中的引用路径不存在：${target}`).toBe(true);
    }
  });
});
