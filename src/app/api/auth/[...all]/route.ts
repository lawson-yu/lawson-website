import { toNextJsHandler } from "better-auth/next-js";
import type { NextRequest } from "next/server";
import { isSiteOwner } from "@/lib/auth-policy";
import { getAuth, isAuthConfigured } from "@/server/auth";

function unavailable(request: NextRequest, method: "GET" | "POST") {
  if (
    method === "GET" &&
    new URL(request.url).pathname.endsWith("/get-session")
  ) {
    return Response.json(null);
  }

  return Response.json({ message: "登录尚未配置。" }, { status: 503 });
}

export function GET(request: NextRequest) {
  if (!isAuthConfigured()) return unavailable(request, "GET");
  return toNextJsHandler(getAuth()!).GET(request);
}

export async function POST(request: NextRequest) {
  if (!isAuthConfigured()) return unavailable(request, "POST");
  if (new URL(request.url).pathname.endsWith("/sign-in/email")) {
    const body = await request.clone().json().catch(() => null);
    if (!isSiteOwner(typeof body?.email === "string" ? body.email : null, true)) {
      return Response.json({ message: "邮箱或密码错误。" }, { status: 401 });
    }
  }
  return toNextJsHandler(getAuth()!).POST(request);
}
