"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  CheckCircle2,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Settings,
  Sun,
  UserCircle2,
  Users,
  X,
} from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { prefetchBootstrap } from "@/lib/cache/client-store";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/profiles", label: "AI Profiles", icon: Users },
  { href: "/knowledge", label: "Knowledge Base", icon: BookOpen },
  { href: "/readiness", label: "Readiness Check", icon: CheckCircle2 },
  { href: "/prep", label: "Preparation Chat", icon: MessageSquare },
  { href: "/mock", label: "AI Interviewer", icon: Mic },
  { href: "/live", label: "Live Room", icon: Radio, badge: "Live" },
  { href: "/history", label: "Session History", icon: History },
  { href: "/settings/api", label: "API Settings", icon: KeyRound },
  { href: "/settings/app", label: "App Settings", icon: Settings },
];

const MOBILE_PRIMARY_TABS = [
  { href: "/", label: "Home", icon: LayoutDashboard },
  { href: "/profiles", label: "Profiles", icon: Users },
  { href: "/mock", label: "Interviewer", icon: Mic },
  { href: "/live", label: "Live", icon: Radio },
];

export function AppShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    void supabase.auth.getSession().then(({ data }) => {
      const email = data.session?.user?.email ?? null;
      setUserEmail(email);
      if (email) prefetchBootstrap();
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const email = session?.user?.email ?? null;
      setUserEmail(email);
      if (email) prefetchBootstrap();
    });
    return () => subscription.unsubscribe();
  }, []);

  const isAuthPage =
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/forgot-password" ||
    pathname === "/reset-password" ||
    pathname === "/offline";

  if (isAuthPage) {
    return <div className="min-h-screen bg-surface-0">{children}</div>;
  }

  const handleSignOut = async () => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  };

  return (
    <div className="flex min-h-dvh w-full overflow-x-hidden bg-surface-0 text-[var(--text-primary)]">
      {/* Desktop Sticky Collapsible Sidebar */}
      <aside
        className={cn(
          "hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:shrink-0 lg:flex-col lg:border-r lg:border-border-subtle lg:bg-surface-1 transition-all duration-200",
          sidebarCollapsed ? "lg:w-[4.25rem]" : "lg:w-64"
        )}
      >
        <div
          className={cn(
            "flex h-14 shrink-0 items-center border-b border-border-subtle",
            sidebarCollapsed ? "justify-center px-2" : "justify-between px-4"
          )}
        >
          <Link
            href="/"
            className={cn(
              "flex min-w-0 items-center gap-2.5",
              sidebarCollapsed && "hidden"
            )}
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-white">
              <Radio className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight">
                Live Copilot
              </p>
              <p className="truncate text-[11px] text-[var(--text-muted)]">
                Real-Time AI Assistant
              </p>
            </div>
          </Link>

          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="btn-ghost h-8 w-8 shrink-0 p-0"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2.5 py-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                className={cn(
                  "flex items-center rounded-lg py-2 text-sm font-medium transition-colors",
                  sidebarCollapsed
                    ? "justify-center px-2"
                    : "justify-between px-3",
                  active
                    ? "bg-accent-muted text-accent"
                    : "text-[var(--text-secondary)] hover:bg-surface-2 hover:text-[var(--text-primary)]"
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && (
                    <span className="truncate">{item.label}</span>
                  )}
                </span>
                {!sidebarCollapsed && item.badge && (
                  <span className="shrink-0 rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-semibold text-accent">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="shrink-0 border-t border-border-subtle p-2.5 space-y-2">
          <div
            className={cn(
              "flex items-center",
              sidebarCollapsed
                ? "flex-col gap-1.5"
                : "justify-between px-1 py-0.5"
            )}
          >
            <button
              type="button"
              onClick={toggleTheme}
              className="btn-ghost px-2 py-1.5 text-xs"
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-label="Toggle color theme"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="h-3.5 w-3.5 shrink-0" />
                  {!sidebarCollapsed && <span>Light</span>}
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 shrink-0" />
                  {!sidebarCollapsed && <span>Dark</span>}
                </>
              )}
            </button>
            {userEmail && (
              <button
                type="button"
                onClick={handleSignOut}
                title="Sign out"
                className="btn-ghost px-2 py-1.5 text-xs text-rose-400 hover:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                {!sidebarCollapsed && <span>Sign out</span>}
              </button>
            )}
          </div>
          {userEmail && !sidebarCollapsed && (
            <div className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-2">
              <UserCircle2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <span className="truncate text-xs text-[var(--text-secondary)]">
                {userEmail}
              </span>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-border-subtle bg-surface-1/95 px-4 backdrop-blur lg:hidden">
          <Link href="/" className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-white">
              <Radio className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-semibold">Live Copilot</span>
          </Link>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleTheme}
              className="btn-ghost p-2"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="btn-ghost p-2"
              aria-label="Open navigation menu"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" />
              ) : (
                <Menu className="h-5 w-5" />
              )}
            </button>
          </div>
        </header>

        {/* Mobile Drawer (positioned cleanly between top header and bottom tab bar) */}
        {mobileMenuOpen && (
          <div className="fixed inset-x-0 top-14 bottom-16 z-40 overflow-y-auto overscroll-contain bg-surface-0/95 p-4 backdrop-blur lg:hidden">
            <nav className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "flex items-center justify-between rounded-xl px-4 py-3 text-sm font-medium",
                      active
                        ? "bg-accent-muted text-accent"
                        : "text-[var(--text-secondary)] hover:bg-surface-2"
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge && (
                      <span className="rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-semibold text-accent">
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
            {userEmail && (
              <div className="mt-6 border-t border-border-subtle pt-4">
                <p className="mb-2 px-2 text-xs text-[var(--text-muted)]">
                  Signed in as {userEmail}
                </p>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="btn-secondary w-full justify-start text-rose-400"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
              </div>
            )}
          </div>
        )}

        <main className="min-w-0 flex-1 px-4 py-5 pb-24 sm:px-6 lg:px-8 lg:pb-8">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>

        {/* Mobile Bottom Tab Navigation */}
        <nav className="fixed bottom-0 inset-x-0 z-30 flex h-16 items-center justify-around border-t border-border-subtle bg-surface-1/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
          {MOBILE_PRIMARY_TABS.map((tab) => {
            const Icon = tab.icon;
            const active =
              tab.href === "/"
                ? pathname === "/"
                : pathname.startsWith(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-medium",
                  active
                    ? "text-accent"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                )}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)]"
          >
            <Menu className="h-4 w-4" />
            <span>More</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
