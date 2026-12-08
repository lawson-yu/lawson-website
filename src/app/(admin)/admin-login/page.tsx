"use client";

import { createAuthClient } from "better-auth/react";
import { AlertCircle, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const authClient = createAuthClient();

export default function AdminLogin() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const result = await authClient.signIn.email({
        email: String(data.get("email") ?? ""),
        password: String(data.get("password") ?? ""),
      });
      if (result.error) {
        setError("登录失败，请检查邮箱和密码，或稍后重试。");
      } else {
        router.push("/admin");
        router.refresh();
      }
    } catch {
      setError("登录失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="admin-page flex min-h-svh w-full items-center justify-center p-4 sm:p-6 md:p-10">
      <div className="w-full max-w-sm">
        <Card className="py-6 [--card-spacing:--spacing(6)]">
          <CardHeader className="gap-1.5">
            <p className="text-xs font-medium tracking-[0.18em] text-muted-foreground uppercase">
              LAWSON · 后台管理
            </p>
            <CardTitle className="text-xl">
              <h1>站长登录</h1>
            </CardTitle>
            <CardDescription>
              使用站长邮箱和密码登录管理后台
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-col gap-5" onSubmit={signIn}>
              <div className="grid gap-2">
                <Label htmlFor="admin-email">邮箱</Label>
                <Input
                  id="admin-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  placeholder="owner@example.com"
                  className="h-11"
                  required
                  disabled={busy}
                  aria-invalid={Boolean(error)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="admin-password">密码</Label>
                <Input
                  id="admin-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  className="h-11"
                  required
                  disabled={busy}
                  aria-invalid={Boolean(error)}
                />
              </div>
              {error && (
                <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
                  <AlertCircle aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <Button type="submit" size="lg" className="h-11 w-full" disabled={busy}>
                {busy ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden="true" />
                    登录中…
                  </>
                ) : (
                  "登录"
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
