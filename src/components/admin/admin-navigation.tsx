"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { BookOpen, Folder, House, Tags, Users } from "lucide-react";
import { SidebarContent, SidebarGroup, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, Sidebar, useSidebar } from "@/components/ui/sidebar";

const items = [
  { href: "/admin", icon: House },
  { href: "/admin/articles", icon: BookOpen },
  { href: "/admin/articles/tags", icon: Tags },
  { href: "/admin/projects", icon: Folder },
  { href: "/admin/visitors", icon: Users },
];

export function AdminNavigation({ labels, navigationLabel, subtitle }: { labels: string[]; navigationLabel: string; subtitle: string }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  const active = items.slice().reverse().find(({ href }) => pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`)))?.href;
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link href="/zh" className="px-2 py-2 font-bold text-sidebar-foreground group-data-[collapsible=icon]:hidden">LAWSON</Link>
        <span className="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">{subtitle}</span>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <nav aria-label={navigationLabel}>
            <SidebarMenu>
              {items.map(({ href, icon: Icon }, index) => (
                <SidebarMenuItem key={href}>
                  <SidebarMenuButton render={<Link href={href} aria-current={active === href ? "page" : undefined} />} isActive={active === href} tooltip={labels[index]}>
                    <Icon aria-hidden="true" /><span>{labels[index]}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </nav>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
