try {
  const url = new URL(process.env.DATABASE_URL);
  if (
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    url.hostname !== "postgres" ||
    (url.port && url.port !== "5432") ||
    decodeURIComponent(url.pathname.slice(1)) !== process.env.POSTGRES_DB ||
    url.hash ||
    [...url.searchParams].some(([name, value]) => name !== "schema" || value !== "public")
  ) throw new Error();
} catch {
  console.error("生产 DATABASE_URL 必须指向生产 Compose 的 postgres 服务及其 public schema。请检查 .env.production。");
  process.exitCode = 1;
}
