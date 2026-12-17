import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { mediaHostsFromBaseUrls } from "./src/lib/image-optimization";

function getLocalDevOrigins() {
  if (process.env.NODE_ENV === "production") return [];
  const origins: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) origins.push(entry.address);
    }
  }
  return origins;
}

// 可交给图片优化器的远程媒体主机：来自构建期的媒体基址配置，并同步给客户端判定逻辑。
const mediaImageHosts = mediaHostsFromBaseUrls([
  process.env.MEDIA_PUBLIC_BASE_URL,
  process.env.MEDIA_BASE_URL,
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
]);

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_OPTIMIZABLE_IMAGE_HOSTS: mediaImageHosts.join(",") },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: mediaImageHosts.map((host) => {
      const [hostname, port] = host.split(":");
      return { protocol: "https" as const, hostname, ...(port ? { port } : {}) };
    }),
  },
  allowedDevOrigins: [
    "127.0.0.1",
    ...getLocalDevOrigins(),
    ...(process.env.NEXT_DEV_ALLOWED_ORIGINS ?? "").split(",").map((hostname) => hostname.trim()).filter(Boolean),
  ],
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
