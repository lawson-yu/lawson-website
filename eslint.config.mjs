import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "**/article-card.tsx",
      "**/article-list-card.tsx",
      "**/articles/*/page.tsx",
      "**/projects/*/page.tsx",
      "**/project-showcase.tsx",
      "**/markdown-image.tsx",
      "**/media-uploader.tsx",
    ],
    rules: { "@next/next/no-img-element": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".pi/**",
    ".agents/skills/impeccable/scripts/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
