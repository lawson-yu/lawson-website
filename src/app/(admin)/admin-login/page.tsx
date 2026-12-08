"use client";

import { createAuthClient } from "better-auth/react";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

const authClient = createAuthClient();

export default function AdminLogin() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      const result = await authClient.signIn.email({ email: String(data.get("email")), password: String(data.get("password")) });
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
    <main className="admin-page">
      <h1>站长登录</h1>
      <form onSubmit={signIn}>
        <p><label>邮箱 <input name="email" type="email" autoComplete="username" required /></label></p>
        <p><label>密码 <input name="password" type="password" autoComplete="current-password" required /></label></p>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy}>登录</button>
      </form>
    </main>
  );
}
