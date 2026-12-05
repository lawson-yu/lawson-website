import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const projectEntries = [
  ".gitignore",
  "next.config.ts",
  "package.json",
  "public",
  "src",
  "tsconfig.json",
];

export function copyIsolatedNextProject(sourceRoot, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of projectEntries) {
    cpSync(join(sourceRoot, entry), join(destination, entry), { recursive: true });
  }
  const sourceModules = join(sourceRoot, "node_modules");
  const isolatedModules = join(destination, "node_modules");
  mkdirSync(isolatedModules);
  for (const entry of readdirSync(sourceModules)) {
    const source = join(sourceModules, entry);
    if (entry === ".pnpm") {
      execFileSync("cp", ["-al", source, isolatedModules]);
    } else {
      cpSync(source, join(isolatedModules, entry), { recursive: true, verbatimSymlinks: true });
    }
  }
}

export function writeIsolatedNextTsconfig(sourceRoot, destination) {
  cpSync(
    join(sourceRoot, "tests", "fixtures", "public-site.tsconfig.json"),
    join(destination, "tsconfig.public-test.json"),
  );
}

export const ISOLATED_NEXT_TSCONFIG = "tsconfig.public-test.json";
export const ISOLATED_NEXT_DIST_DIR = ".next-public-test";
export const ISOLATED_NEXT_ENV = {
  TEST_NEXT_DIST_DIR: ISOLATED_NEXT_DIST_DIR,
  TEST_NEXT_TSCONFIG_PATH: ISOLATED_NEXT_TSCONFIG,
};
export const PRISMA_BIN = (sourceRoot) => join(sourceRoot, "node_modules", ".bin", "prisma");
