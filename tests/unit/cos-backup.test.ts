import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  buildBackupObjectKey,
  downloadBackupFile,
  listBackupFiles,
  resolveCosBackupConfig,
  uploadBackupFile,
} from "../../scripts/cos-backup.mjs";

const tempDirs: string[] = [];

function createTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "lawson-cos-backup-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("cos-backup 脚本配置与 COS SDK 适配", () => {
  test("未配置 COS_BACKUP_BUCKET 时返回 null，缺少密钥时报错", () => {
    expect(resolveCosBackupConfig({})).toBeNull();
    expect(() =>
      resolveCosBackupConfig({
        COS_BACKUP_BUCKET: "lawson-backup-123",
      }),
    ).toThrow(/COS_BACKUP_SECRET_ID/);

    expect(
      resolveCosBackupConfig({
        COS_BACKUP_BUCKET: "lawson-backup-123",
        COS_BACKUP_REGION: "ap-shanghai",
        COS_BACKUP_PREFIX: "/custom/prefix/",
        COS_BACKUP_SECRET_ID: "id-1",
        COS_BACKUP_SECRET_KEY: "key-1",
      }),
    ).toEqual({
      bucket: "lawson-backup-123",
      region: "ap-shanghai",
      prefix: "custom/prefix",
      secretId: "id-1",
      secretKey: "key-1",
    });
  });

  test("对象 key 自动规范前缀与文件名", () => {
    expect(buildBackupObjectKey("/tmp/backups/lawson_website-20261211T000000Z.dump")).toBe(
      "lawson-website/postgres/lawson_website-20261211T000000Z.dump",
    );
    expect(buildBackupObjectKey("a.dump", "/db/")).toBe("db/a.dump");
  });

  test("upload/download/list 正确调用 COS client", async () => {
    const dir = createTempDir();
    const dumpPath = join(dir, "lawson_website-20261211T000000Z.dump");
    writeFileSync(dumpPath, "PGDMP-fake-content");

    const config = {
      bucket: "lawson-backup-123",
      region: "na-siliconvalley",
      prefix: "lawson-website/postgres",
      secretId: "id",
      secretKey: "key",
    };

    const uploaded: Array<Record<string, unknown>> = [];
    const fakeClient = {
      putObject(params: Record<string, unknown>, callback: (err: unknown, data?: unknown) => void) {
        uploaded.push(params);
        callback(null, { statusCode: 200 });
      },
      getObject(
        params: { Output: NodeJS.WritableStream },
        callback: (err: unknown, data?: unknown) => void,
      ) {
        params.Output.on("finish", () => callback(null, { statusCode: 200 }));
        params.Output.end("restored-bytes");
      },
      getBucket(_params: Record<string, unknown>, callback: (err: unknown, data?: unknown) => void) {
        callback(null, {
          Contents: [
            {
              Key: "lawson-website/postgres/lawson_website-20261201T000000Z.dump",
              Size: "100",
              LastModified: "2026-12-01T00:00:00.000Z",
            },
            {
              Key: "lawson-website/postgres/lawson_website-20261211T000000Z.dump",
              Size: "200",
              LastModified: "2026-12-11T00:00:00.000Z",
            },
          ],
        });
      },
    };

    const uploadResult = await uploadBackupFile({
      filePath: dumpPath,
      config,
      client: fakeClient as never,
    });
    expect(uploadResult.key).toBe("lawson-website/postgres/lawson_website-20261211T000000Z.dump");
    expect(uploaded[0]).toMatchObject({
      Bucket: "lawson-backup-123",
      Region: "na-siliconvalley",
      Key: "lawson-website/postgres/lawson_website-20261211T000000Z.dump",
    });

    const outPath = join(dir, "nested", "downloaded.dump");
    await downloadBackupFile({
      fileName: "lawson_website-20261211T000000Z.dump",
      outputPath: outPath,
      config,
      client: fakeClient as never,
    });
    expect(readFileSync(outPath, "utf8")).toBe("restored-bytes");

    const listed = await listBackupFiles({ config, client: fakeClient as never });
    expect(listed.map((item: { name: string }) => item.name)).toEqual([
      "lawson_website-20261211T000000Z.dump",
      "lawson_website-20261201T000000Z.dump",
    ]);
  });
});
