import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  ...(process.env.TEST_NEXT_DIST_DIR ? { distDir: process.env.TEST_NEXT_DIST_DIR } : {}),
  ...(process.env.TEST_NEXT_TSCONFIG_PATH ? { typescript: { tsconfigPath: process.env.TEST_NEXT_TSCONFIG_PATH } } : {}),
  cacheComponents: true,
  partialPrefetching: true,
  output: "standalone",
  turbopack: {
    rules: {
      "globals.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);
