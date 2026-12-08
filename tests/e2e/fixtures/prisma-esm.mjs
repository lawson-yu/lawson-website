import { PrismaPg } from "@prisma/adapter-pg";

/**
 * 通过原生 ESM 动态加载 Prisma 7 生成客户端与演示 seed，避免 Playwright CJS 编译触发 import.meta 报错。
 * @param {string} connectionString
 * @returns {Promise<import("../../../src/generated/prisma/client.ts").PrismaClient>}
 */
export async function createPrismaClient(connectionString) {
  const { PrismaClient } = await import("../../../src/generated/prisma/client.ts");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/**
 * 通过原生 ESM 动态加载并执行演示库 seed。
 * @param {string} connectionString
 */
export async function seedDemoDatabase(connectionString) {
  const { seedDemoDatabase: runSeed } = await import("../../../prisma/seed.ts");
  return runSeed(connectionString);
}
