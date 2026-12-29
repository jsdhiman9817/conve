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
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  isLive?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard },
      { href: "/profiles", label: "AI Profiles", icon: Users },
      { href: "/knowledge", label: "Knowledge Base", icon: BookOpen },
      { href: "/readiness", label: "Readiness Check", icon: CheckCircle2 },
    ],
  },
  {
    label: "Sessions",
    items: [
      { href: "/prep", label: "Preparation Chat", icon: MessageSquare },
      { href: "/mock", label: "AI Interviewer", icon: Mic },
      { href: "/live", label: "Live Room", icon: Radio, isLive: true },
      { href: "/history", label: "Session History", icon: History },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/settings/api", label: "API Settings", icon: KeyRound },
      { href: "/settings/app", label: "App Settings", icon: Settings },
    ],
  },
];

const MOBILE_PRIMARY_TABS = [
  { href: "/", label: "Home", icon: LayoutDashboard },
  { href: "/profiles", label: "Profiles", icon: Users },
  { href: "/mock", label: "Interviewer", icon: Mic },
  { href: "/live", label: "Live", icon: Radio },
];

function StudioMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      className={className}
    >
      <circle cx="8" cy="12" r="2.25" fill="currentColor" />
      <path
        d="M12.5 8.5a5 5 0 0 1 0 7"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M16 5.75a8.75 8.75 0 0 1 0 12.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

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
    return <div className="min-h-screen bg-surface-1">{children}</div>;
  }

  const handleSignOut = async () => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  };

  return (
    <div className="flex min-h-dvh w-full overflow-x-clip bg-surface-1 text-[var(--text-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-surface-2 focus:px-3 focus:py-2 focus:text-sm focus:text-[var(--text-primary)] focus:border focus:border-border-strong"
      >
        Skip to main content
      </a>

      {/* Desktop Sticky Collapsible Sidebar (256px / 68px collapsed) */}
      <aside
        className={cn(
          "hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:shrink-0 lg:flex-col lg:border-r lg:border-border-subtle lg:bg-surface-0 transition-[width] duration-200 ease-unslop",
          sidebarCollapsed ? "lg:w-[68px]" : "lg:w-64"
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
              "flex min-w-0 items-center gap-2.5 text-[var(--text-primary)]",
              sidebarCollapsed && "hidden"
            )}
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-2 text-[var(--accent-text)]">
              <StudioMark className="h-4 w-4" />
            </div>
            <span className="truncate text-[15px] font-medium">
              Live Copilot
            </span>
          </Link>

          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="btn-ghost h-8 w-8 shrink-0 p-0"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} />
            ) : (
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>
        </div>

        <nav
          aria-label="Primary"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4"
        >
          {NAV_GROUPS.map((group, groupIdx) => (
            <div key={group.label} className={groupIdx > 0 ? "mt-6" : ""}>
              {!sidebarCollapsed && (
                <p className="mb-2 px-2.5 text-xs text-[var(--text-muted)]">
                  {group.label}
                </p>
              )}
              <div className="space-y-1">
                {group.items.map((item) => {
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
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex h-9 items-center rounded-lg text-sm transition-[background-color,color] duration-150 ease-unslop",
                        sidebarCollapsed
                          ? "justify-center px-2"
                          : "justify-between px-2.5",
                        active
                          ? "bg-surface-3 font-medium text-[var(--text-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                          : "font-normal text-[var(--text-secondary)] hover:bg-surface-2 hover:text-[var(--text-primary)]"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="flex w-4 shrink-0 items-center justify-center">
                          <Icon
                            className={cn(
                              "h-4 w-4",
                              active
                                ? "text-[var(--text-primary)]"
                                : "text-[var(--text-muted)]"
                            )}
                            strokeWidth={1.5}
                          />
                        </span>
                        {!sidebarCollapsed && (
                          <span className="truncate">{item.label}</span>
                        )}
                      </span>
                      {!sidebarCollapsed && item.isLive && (
                        <span
                          className={cn(
                            "status-dot",
                            active ? "bg-[var(--accent)]" : "bg-[var(--text-muted)]"
                          )}
                          aria-hidden="true"
                        />
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="shrink-0 space-y-2 border-t border-border-subtle p-3">
          <div
            className={cn(
              "flex items-center",
              sidebarCollapsed
                ? "flex-col gap-1.5"
                : "justify-between"
            )}
          >
            <button
              type="button"
              onClick={toggleTheme}
              className="btn-ghost h-8 px-2 text-xs"
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-label="Toggle color theme"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                  {!sidebarCollapsed && <span>Light</span>}
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                  {!sidebarCollapsed && <span>Dark</span>}
                </>
              )}
            </button>
            {userEmail && (
              <button
                type="button"
                onClick={handleSignOut}
                title="Sign out"
                className="btn-ghost h-8 px-2 text-xs text-[var(--negative)] hover:text-[var(--negative)]"
              >
                <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                {!sidebarCollapsed && <span>Sign out</span>}
              </button>
            )}
          </div>
          {userEmail && !sidebarCollapsed && (
            <div className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface-2 px-2.5 py-2">
              <UserCircle2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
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
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-border-subtle bg-surface-0 px-4 lg:hidden">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-border-strong bg-surface-2 text-[var(--accent-text)]">
              <StudioMark className="h-4 w-4" />
            </div>
            <span className="text-[15px] font-medium">Live Copilot</span>
          </Link>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleTheme}
              className="btn-ghost h-9 w-9 p-0"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="btn-ghost h-9 w-9 p-0"
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Menu className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-x-0 top-14 bottom-16 z-40 overflow-y-auto overscroll-contain bg-surface-1 p-4 lg:hidden">
            <nav aria-label="Mobile menu" className="space-y-5">
              {NAV_GROUPS.map((group) => (
                <div key={group.label}>
                  <p className="mb-2 px-3 text-xs text-[var(--text-muted)]">
                    {group.label}
                  </p>
                  <div className="space-y-1">
                    {group.items.map((item) => {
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
                            "flex h-10 items-center justify-between rounded-lg px-3 text-sm",
                            active
                              ? "bg-surface-3 font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-surface-2"
                          )}
                        >
                          <span className="flex items-center gap-2.5">
                            <Icon className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{item.label}</span>
                          </span>
                          {item.isLive && (
                            <span
                              className={cn(
                                "status-dot",
                                active ? "bg-[var(--accent)]" : "bg-[var(--text-muted)]"
                              )}
                              aria-hidden="true"
                            />
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
            {userEmail && (
              <div className="mt-6 border-t border-border-subtle pt-4">
                <p className="mb-2 px-2 text-xs text-[var(--text-muted)]">
                  Signed in as {userEmail}
                </p>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="btn-secondary w-full justify-start text-[var(--negative)]"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.5} />
                  Sign out
                </button>
              </div>
            )}
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:pb-8 focus:outline-none"
        >
          <div className="mx-auto w-full max-w-[1440px]">{children}</div>
        </main>

        {/* Mobile Bottom Tab Navigation */}
        <nav
          aria-label="Primary mobile tabs"
          className="fixed bottom-0 inset-x-0 z-30 flex h-16 items-center justify-around border-t border-border-subtle bg-surface-0 px-2 pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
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
                  "flex flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-medium",
                  active
                    ? "text-[var(--accent-text)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                )}
              >
                <Icon className="h-4 w-4" strokeWidth={1.5} />
                <span>{tab.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
          >
            <Menu className="h-4 w-4" strokeWidth={1.5} />
            <span>More</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
