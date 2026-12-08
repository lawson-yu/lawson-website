import { createServer, type Socket } from "node:net";
import { performance } from "node:perf_hooks";
import { describe, expect, test } from "vitest";
import { getPrisma } from "@/server/db";

describe("db", () => {
  test("数据库接受连接却不响应时，在健康检查期限内失败", { timeout: 5_000 }, async () => {
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));

    const address = server.address();
    if (!address || typeof address === "string") {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw new Error("无法获取本地测试监听端口");
    }

    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = `postgresql://test:test@127.0.0.1:${address.port}/test`;
    const prisma = getPrisma();

    try {
      const started = performance.now();
      await expect(prisma.$queryRaw`SELECT 1`).rejects.toThrow(/timeout|timed out/i);
      expect(performance.now() - started, "必须在 Docker 的 5 秒超时前结束").toBeLessThan(4_500);
    } finally {
      for (const socket of sockets) socket.destroy();
      await prisma.$disconnect();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (originalUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalUrl;
    }
  });
});
