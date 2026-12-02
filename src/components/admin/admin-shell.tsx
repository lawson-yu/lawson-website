import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowUpRight } from "lucide-react";
import { SignOutButton } from "@/components/public-site/public-authentication";
import { buttonVariants } from "@/components/ui/button";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AdminNavigation } from "./admin-navigation";

export async function AdminShell({ userEmail, children }: { userEmail: string; children: ReactNode }) {
  const t = await getTranslations({ locale: "zh", namespace: "Admin" });
  return (
    <TooltipProvider>
      <SidebarProvider className="admin-studio">
        <AdminNavigation labels={[t("homeTitle"), t("articlesTitle"), t("tagsTitle"), t("projectsTitle"), t("visitorRecords")]} navigationLabel={t("adminNavigation")} subtitle={t("adminSubtitle")} />
        <div className="min-w-0 flex-1">
          <header className="admin-studio__top">
            <SidebarTrigger aria-label={t("toggleSidebar")} />
            <div className="admin-studio__account">
              <span className="admin-studio__user">{t("signedIn", { email: userEmail })}</span>
              <Link className={buttonVariants({ variant: "ghost", size: "sm", className: "admin-studio__exit" })} href="/zh" target="_blank" rel="noreferrer">
                {t("browseWebsite")} <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
              <SignOutButton label={t("signOut")} />
            </div>
          </header>
          <main className="admin-studio__main" id="admin-main">
            <div className="admin-studio__content">{children}</div>
          </main>
        </div>
      </SidebarProvider>
    </TooltipProvider>
  );
}
