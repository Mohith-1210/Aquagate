"use client";

import React, { useState } from "react";
import Link from "next/link";

export type NavSection = "audit" | "guidelines" | "history";

interface AppShellProps {
  activeNav: NavSection;
  onNewAuditClick?: () => void;
  children: React.ReactNode;
}

/** Minimalist geometric line-art shrimp brand mark (distinct from Screen 0 watercolor artwork). */
function SidebarShrimpMark() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-terracotta"
    >
      {/* Curved segmented carapace */}
      <path
        d="M5 17C5 11.4 9.2 7 14.8 7C17.4 7 19.6 8.3 20.5 10.2C18.6 9.8 16.4 10.6 15.1 12.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Inner abdominal segments */}
      <path
        d="M8.5 16.5C8.6 13.4 10.9 11 14 11"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M11.6 7.5L12.6 10.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M8.2 9.4L10.3 12.1"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Tail fan & dual geometric antennae */}
      <path
        d="M5 17L3 19.5M5 17L6.8 20"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M20.5 10.2C21.5 8.5 22 6.4 20.8 4.8"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <circle cx="17.6" cy="8.7" r="0.85" fill="currentColor" />
    </svg>
  );
}

/** Full-viewport seamless SVG pond & stylized shrimp pattern (5–7% ink, zero rectangular edges). */
function SeamlessPondBackdrop() {
  return (
    <div
      className="pointer-events-none fixed inset-0 md:left-56 z-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      <svg
        className="animate-coastal-drift w-[calc(100%+72px)] h-[calc(100%+72px)] -ml-9 -mt-9 opacity-[0.06]"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="aquagate-pond-ripples"
            width="360"
            height="360"
            patternUnits="userSpaceOnUse"
          >
            {/* Concentric pond surface ripples */}
            <circle
              cx="92"
              cy="96"
              r="34"
              fill="none"
              stroke="#261A14"
              strokeWidth="1.1"
            />
            <circle
              cx="92"
              cy="96"
              r="58"
              fill="none"
              stroke="#261A14"
              strokeWidth="0.8"
              strokeDasharray="6 6"
            />
            <circle
              cx="278"
              cy="264"
              r="42"
              fill="none"
              stroke="#D95D39"
              strokeWidth="1"
            />
            <circle
              cx="278"
              cy="264"
              r="70"
              fill="none"
              stroke="#261A14"
              strokeWidth="0.75"
              strokeDasharray="4 7"
            />

            {/* Gentle pond water contours wrapping seamlessly across tile boundaries */}
            <path
              d="M0 180 Q 90 155 180 180 T 360 180"
              fill="none"
              stroke="#261A14"
              strokeWidth="0.9"
            />
            <path
              d="M0 320 Q 90 300 180 320 T 360 320"
              fill="none"
              stroke="#261A14"
              strokeWidth="0.75"
            />
            <path
              d="M0 40 Q 90 20 180 40 T 360 40"
              fill="none"
              stroke="#D95D39"
              strokeWidth="0.75"
            />

            {/* Stylized shrimp silhouette #1 */}
            <g transform="translate(230 62) rotate(14)">
              <path
                d="M12 42 C12 22 26 10 46 10 C55 10 62 14 66 20 C59 19 52 22 48 27"
                fill="none"
                stroke="#261A14"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="M23 40 C24 30 32 23 42 23"
                fill="none"
                stroke="#261A14"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
              <path
                d="M12 42 L6 49 M12 42 L17 50 M66 20 C72 14 75 7 70 2"
                fill="none"
                stroke="#261A14"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
            </g>

            {/* Stylized shrimp silhouette #2 */}
            <g transform="translate(64 236) rotate(-18) scale(0.88)">
              <path
                d="M12 42 C12 22 26 10 46 10 C55 10 62 14 66 20 C59 19 52 22 48 27"
                fill="none"
                stroke="#D95D39"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="M23 40 C24 30 32 23 42 23"
                fill="none"
                stroke="#D95D39"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
              <path
                d="M12 42 L6 49 M12 42 L17 50 M66 20 C72 14 75 7 70 2"
                fill="none"
                stroke="#D95D39"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#aquagate-pond-ripples)" />
      </svg>
    </div>
  );
}

export function AppShell({ activeNav, onNewAuditClick, children }: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navLinkClass = (isActive: boolean) =>
    isActive
      ? "flex items-center gap-gutter-sm px-3.5 py-2.5 rounded-full bg-terracotta text-on-terracotta font-label text-label-lg"
      : "flex items-center gap-gutter-sm px-3.5 py-2.5 rounded-full text-on-espresso hover:bg-espresso-hover font-label text-label-lg transition-colors duration-state-change ease-out";

  return (
    <div className="min-h-screen w-full flex flex-col md:flex-row bg-surface">
      {/* Mobile Top Bar (< md) */}
      <div className="flex md:hidden items-center justify-between bg-espresso text-on-espresso px-4 py-3 z-30 border-b border-espresso-hover">
        <Link href="/" className="flex items-center gap-gutter-sm">
          <SidebarShrimpMark />
          <span className="font-display text-headline-md text-on-espresso leading-none">
            AquaGate
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          aria-label="Toggle navigation menu"
          className="inline-flex items-center justify-center w-10 h-10 rounded-full hover:bg-espresso-hover text-on-espresso"
        >
          <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
            {mobileMenuOpen ? "close" : "menu"}
          </span>
        </button>
      </div>

      {mobileMenuOpen && (
        <div className="md:hidden bg-espresso text-on-espresso px-4 pb-4 z-30 border-b border-espresso-hover">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-gutter-xs">
            <Link
              href="/audit?reset=1"
              onClick={() => {
                setMobileMenuOpen(false);
                onNewAuditClick?.();
              }}
              aria-current={activeNav === "audit" ? "page" : undefined}
              className={navLinkClass(activeNav === "audit")}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                add
              </span>
              <span>+ New Audit</span>
            </Link>
            <Link
              href="/guidelines"
              onClick={() => setMobileMenuOpen(false)}
              aria-current={activeNav === "guidelines" ? "page" : undefined}
              className={navLinkClass(activeNav === "guidelines")}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                public
              </span>
              <span>Country Guidelines</span>
            </Link>
            <Link
              href="/history"
              onClick={() => setMobileMenuOpen(false)}
              aria-current={activeNav === "history" ? "page" : undefined}
              className={navLinkClass(activeNav === "history")}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                history
              </span>
              <span>History</span>
            </Link>
          </nav>
        </div>
      )}

      {/* Slim Deep Espresso Sidebar (ONLY 3 items, matching Stitch layout) */}
      <aside className="hidden md:flex w-56 shrink-0 min-h-screen bg-espresso text-on-espresso flex-col justify-between p-gutter-lg z-20 sticky top-0 h-screen">
        <div className="flex flex-col gap-gutter-xl">
          <Link href="/" className="flex items-center gap-gutter-sm group">
            <SidebarShrimpMark />
            <span className="font-display text-headline-md text-on-espresso leading-none">
              AquaGate
            </span>
          </Link>

          <nav aria-label="Primary navigation" className="flex flex-col gap-gutter-xs">
            <Link
              href="/audit?reset=1"
              onClick={() => onNewAuditClick?.()}
              aria-current={activeNav === "audit" ? "page" : undefined}
              className={navLinkClass(activeNav === "audit")}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                add
              </span>
              <span>+ New Audit</span>
            </Link>
            <Link
              href="/guidelines"
              aria-current={activeNav === "guidelines" ? "page" : undefined}
              className={navLinkClass(activeNav === "guidelines")}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                public
              </span>
              <span>Country Guidelines</span>
            </Link>
            <Link
              href="/history"
              aria-current={activeNav === "history" ? "page" : undefined}
              className={navLinkClass(activeNav === "history")}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                history
              </span>
              <span>History</span>
            </Link>
          </nav>
        </div>

        <div className="border-t border-espresso-hover pt-gutter-md flex flex-col gap-2">
          <p className="font-mono text-mono-sm text-espresso-muted">MPEDA e-PHT · CAA</p>
          <div className="flex items-center gap-3 font-body text-[12px] text-espresso-muted">
            <Link href="/privacy" className="hover:text-on-espresso hover:underline">
              Privacy
            </Link>
            <span aria-hidden="true">·</span>
            <Link href="/terms" className="hover:text-on-espresso hover:underline">
              Terms
            </Link>
          </div>
        </div>
      </aside>

      {/* Main Workspace with seamless full-viewport pond ripples & shrimp silhouettes */}
      <main className="flex-1 min-h-screen bg-surface relative overflow-x-hidden flex flex-col">
        <SeamlessPondBackdrop />
        <div className="relative z-10 flex-1 flex flex-col">{children}</div>
      </main>
    </div>
  );
}
