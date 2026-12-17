import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "**/content-cover.tsx",
      "**/articles/*/page.tsx",
      "**/projects/*/page.tsx",
      "**/reading-image-lightbox.tsx",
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
    "test-results/**",
    "playwright-report/**",
    "blob-report/**",
    "reports/performance/**",
    // Orca 在此目录下检出本仓库的其他分支。
    "lawson-website/**",
  ]),
]);

export default eslintConfig;
