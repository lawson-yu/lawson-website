import "server-only";

import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { isSiteOwner } from "@/lib/auth-policy";
import { getPrisma } from "./db";

function hasValue(value: string | undefined) {
  return Boolean(value?.trim());
}

export function isAuthConfigured() {
  return (
    hasValue(process.env.DATABASE_URL) &&
    hasValue(process.env.BETTER_AUTH_URL) &&
    hasValue(process.env.BETTER_AUTH_SECRET)
  );
}

function createAuth() {
  return betterAuth({
    appName: "Lawson Website",
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    database: prismaAdapter(getPrisma(), { provider: "postgresql" }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    disabledPaths: ["/request-password-reset", "/reset-password", "/forget-password", "/change-password"],
    rateLimit: { enabled: true, customRules: { "/sign-in/email": { window: 60, max: 5 } } },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const email = typeof ctx.body?.email === "string" ? ctx.body.email : null;
        if (!isSiteOwner(email, true)) {
          throw new APIError("UNAUTHORIZED", { message: "邮箱或密码错误。" });
        }
      }),
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
    },
  });
}

type AuthInstance = ReturnType<typeof createAuth>;
let auth: AuthInstance | undefined;

export function getAuth() {
  if (!isAuthConfigured()) return null;
  if (auth) return auth;
  auth = createAuth();

  return auth;
}

export async function getCurrentSession() {
  const requestHeaders = await headers();
  const configuredAuth = getAuth();
  if (!configuredAuth) return null;
  const session = await configuredAuth.api.getSession({ headers: requestHeaders });
  return session && isSiteOwner(session.user.email, session.user.emailVerified) ? session : null;
}

export async function requireSiteOwner() {
  const session = await getCurrentSession();
  if (!session) redirect("/admin-login");
  if (!isSiteOwner(session.user.email, session.user.emailVerified)) notFound();
  return session;
}
