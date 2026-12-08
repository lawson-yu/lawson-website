import { seedDemoDatabase } from "../../prisma/seed.ts";

const connectionString = process.argv[2];
if (!connectionString) {
  throw new Error("缺少数据库连接字符串参数");
}

await seedDemoDatabase(connectionString);
