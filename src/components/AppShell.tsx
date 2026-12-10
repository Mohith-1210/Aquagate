"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { AppIcon, type AppIconName } from "@/components/AppIcon";
import { SeamlessPondBackdrop } from "@/components/SeamlessPondBackdrop";
import { SidebarShrimpMark } from "@/components/SidebarShrimpMark";

/** Primary application navigation routes highlighted in {@link AppShell}. */
type NavSection = "audit" | "guidelines" | "history" | "verify";

interface AppShellProps {
  activeNav: NavSection | null;
  onNewAuditClick?: () => void;
  children: ReactNode;
}

const NAV_ITEMS: ReadonlyArray<{
  key: NavSection;
  href: string;
  label: string;
  icon: AppIconName;
}> = [
  { key: "audit", href: "/audit?reset=1", label: "+ New Audit", icon: "add" },
  { key: "guidelines", href: "/guidelines", label: "Country Guidelines", icon: "public" },
  { key: "history", href: "/history", label: "History", icon: "history" },
  { key: "verify", href: "/verify", label: "Verify Certificate", icon: "verified" },
];

/**
 * Shared Warm Coastal Editorial shell with responsive navigation rail, skip-target
 * `<main id="main-content">`, and subtle pond backdrop.
 */
export function AppShell({ activeNav, onNewAuditClick, children }: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navLinkClass = (isActive: boolean) =>
    isActive
      ? "flex items-center gap-gutter-sm px-3.5 py-2.5 rounded-full bg-terracotta text-on-terracotta font-label text-label-lg focus-visible:outline-2 focus-visible:outline-[#FAF6F0] focus-visible:outline-offset-2"
      : "flex items-center gap-gutter-sm px-3.5 py-2.5 rounded-full text-on-espresso hover:bg-espresso-hover font-label text-label-lg transition-colors duration-state-change ease-out focus-visible:outline-2 focus-visible:outline-[#D95D39] focus-visible:outline-offset-2";

  const renderNavLinks = (isMobile: boolean) =>
    NAV_ITEMS.map((item) => (
      <Link
        key={item.key}
        href={item.href}
        onClick={() => {
          if (isMobile) setMobileMenuOpen(false);
          if (item.key === "audit") onNewAuditClick?.();
        }}
        aria-current={activeNav === item.key ? "page" : undefined}
        className={navLinkClass(activeNav === item.key)}
      >
        <AppIcon name={item.icon} className="w-[18px] h-[18px] shrink-0" />
        <span>{item.label}</span>
      </Link>
    ));

  return (
    <div className="min-h-screen w-full flex flex-col md:flex-row bg-surface">
      <header className="flex md:hidden items-center justify-between bg-espresso text-on-espresso px-4 py-3 z-30 border-b border-espresso-hover">
        <Link
          href="/"
          className="flex items-center gap-gutter-sm rounded focus-visible:outline-2 focus-visible:outline-[#D95D39] focus-visible:outline-offset-2"
        >
          <SidebarShrimpMark />
          <span className="font-display text-headline-md text-on-espresso leading-none">AquaGate</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-nav-drawer"
          aria-label="Toggle navigation menu"
          className="inline-flex items-center justify-center w-10 h-10 rounded-full hover:bg-espresso-hover text-on-espresso focus-visible:outline-2 focus-visible:outline-[#D95D39] focus-visible:outline-offset-2"
        >
          <AppIcon name={mobileMenuOpen ? "close" : "menu"} className="w-[22px] h-[22px]" />
        </button>
      </header>

      {mobileMenuOpen && (
        <div
          id="mobile-nav-drawer"
          className="md:hidden bg-espresso text-on-espresso px-4 pb-4 z-30 border-b border-espresso-hover"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-gutter-xs">
            {renderNavLinks(true)}
          </nav>
        </div>
      )}

      <aside className="hidden md:flex w-56 shrink-0 min-h-screen bg-espresso text-on-espresso flex-col justify-between p-gutter-lg z-20 sticky top-0 h-screen">
        <div className="flex flex-col gap-gutter-xl">
          <Link
            href="/"
            className="flex items-center gap-gutter-sm group rounded focus-visible:outline-2 focus-visible:outline-[#D95D39] focus-visible:outline-offset-2"
          >
            <SidebarShrimpMark />
            <span className="font-display text-headline-md text-on-espresso leading-none">AquaGate</span>
          </Link>

          <nav aria-label="Primary navigation" className="flex flex-col gap-gutter-xs">
            {renderNavLinks(false)}
          </nav>
        </div>

        <footer className="border-t border-espresso-hover pt-gutter-md flex flex-col gap-2">
          <p className="font-mono text-mono-sm text-espresso-muted">MPEDA e-PHT · CAA</p>
          <div className="flex items-center gap-3 font-body text-[12px] text-espresso-muted">
            <Link
              href="/privacy"
              className="hover:text-on-espresso hover:underline rounded focus-visible:outline-2 focus-visible:outline-[#D95D39] focus-visible:outline-offset-2"
            >
              Privacy
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              href="/terms"
              className="hover:text-on-espresso hover:underline rounded focus-visible:outline-2 focus-visible:outline-[#D95D39] focus-visible:outline-offset-2"
            >
              Terms
            </Link>
          </div>
        </footer>
      </aside>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 min-h-screen bg-surface relative overflow-x-hidden flex flex-col focus:outline-none"
      >
        <SeamlessPondBackdrop />
        <div className="relative z-10 flex-1 flex flex-col">{children}</div>
      </main>
    </div>
  );
}
