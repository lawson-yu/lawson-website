import type { ReactNode } from "react";
import "../globals.css";
import "@/components/public-site/public-site.scss";
import "./admin.scss";

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="admin-theme dark">{children}</body>
    </html>
  );
}
