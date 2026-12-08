import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { getAuthMock } = vi.hoisted(() => ({
  getAuthMock: vi.fn(),
}));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));

vi.mock("@/server/auth", () => ({
  getAuth: getAuthMock,
}));

import { POST } from "@/app/api/admin/media/route";
import { GET as getUpload } from "@/app/uploads/[...key]/route";

describe("媒体路由安全与限流边界", () => {
  const originalAdminEmails = process.env.ADMIN_EMAILS;

  beforeEach(() => {
    process.env.ADMIN_EMAILS = "owner@example.com";
    getAuthMock.mockReset();
  });

  afterEach(() => {
    if (originalAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = originalAdminEmails;
  });

  test("POST /api/admin/media 拦截未配置鉴权、未登录与普通访客", async () => {
    getAuthMock.mockReturnValue(null);
    const unavailable = await POST(new NextRequest("http://localhost/api/admin/media", { method: "POST" }));
    expect(unavailable.status).toBe(401);

    getAuthMock.mockReturnValue({ api: { getSession: async () => null } });
    const unauthenticated = await POST(new NextRequest("http://localhost/api/admin/media", { method: "POST" }));
    expect(unauthenticated.status).toBe(401);

    getAuthMock.mockReturnValue({
      api: {
        getSession: async () => ({
          user: { email: "visitor@example.com", emailVerified: true },
        }),
      },
    });
    const forbiddenVisitor = await POST(new NextRequest("http://localhost/api/admin/media", { method: "POST" }));
    expect(forbiddenVisitor.status).toBe(403);

    getAuthMock.mockReturnValue({
      api: {
        getSession: async () => ({
          user: { email: "owner@example.com", emailVerified: false },
        }),
      },
    });
    const unverifiedOwner = await POST(new NextRequest("http://localhost/api/admin/media", { method: "POST" }));
    expect(unverifiedOwner.status).toBe(403);
  });

  test("POST /api/admin/media 拦截非 multipart、content-length 超限及无头流式超限", async () => {
    getAuthMock.mockReturnValue({
      api: {
        getSession: async () => ({
          user: { email: "owner@example.com", emailVerified: true },
        }),
      },
    });

    const nonMultipart = await POST(
      new NextRequest("http://localhost/api/admin/media", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(nonMultipart.status).toBe(400);

    const headerTooLarge = await POST(
      new NextRequest("http://localhost/api/admin/media", {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data; boundary=test",
          "content-length": String(11 * 1024 * 1024),
        },
        body: "",
      }),
    );
    expect(headerTooLarge.status).toBe(413);

    // 构造无 content-length 的分块流，验证超限时提前 cancel 并返回 413
    let cancelled = false;
    let emittedChunks = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        emittedChunks += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const streamedTooLarge = await POST(
      new NextRequest("http://localhost/api/admin/media", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=test" },
        body: stream,
        duplex: "half",
      }),
    );
    expect(streamedTooLarge.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(emittedChunks).toBeLessThanOrEqual(12);
  });

  test("GET /uploads/[...key] 拦截空路径与路径穿越并返回 404", async () => {
    const empty = await getUpload(new NextRequest("http://localhost/uploads"), {
      params: Promise.resolve({ key: [] }),
    });
    expect(empty.status).toBe(404);

    const traversal = await getUpload(new NextRequest("http://localhost/uploads/../etc/passwd"), {
      params: Promise.resolve({ key: ["..", "etc", "passwd"] }),
    });
    expect(traversal.status).toBe(404);
  });
});
