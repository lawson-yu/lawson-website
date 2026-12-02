import { Suspense, type ReactNode } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { requireSiteOwner } from "@/server/auth";

async function AuthenticatedShell({ children }: { children: ReactNode }) {
  const session = await requireSiteOwner();
  return <AdminShell userEmail={session.user.email}>{children}</AdminShell>;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <Suspense><AuthenticatedShell>{children}</AuthenticatedShell></Suspense>;
}
