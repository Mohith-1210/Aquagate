"use client";

import React, { useId, useState } from "react";
import Link from "next/link";

export type NavSection = "audit" | "guidelines" | "history";

interface AppShellProps {
  activeNav: NavSection;
  onNewAuditClick?: () => void;
  children: React.ReactNode;
}

/** High-craft multi-layered artistic shrimp emblem (matching src/app/icon.svg). */
function SidebarShrimpMark() {
  const uid = useId().replace(/:/g, "");
  const shellId = `${uid}-shell`;
  const bellyId = `${uid}-belly`;
  const antennaId = `${uid}-antenna`;

  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={shellId} x1="26" y1="9" x2="7" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E8925A" />
          <stop offset="52%" stopColor="#D95D39" />
          <stop offset="100%" stopColor="#A83B1E" />
        </linearGradient>
        <linearGradient id={bellyId} x1="24" y1="12" x2="6" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F2B17E" />
          <stop offset="60%" stopColor="#D95D39" />
          <stop offset="100%" stopColor="#9A3318" />
        </linearGradient>
        <linearGradient id={antennaId} x1="27" y1="12" x2="11" y2="5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E8925A" />
          <stop offset="100%" stopColor="#D95D39" stopOpacity="0.72" />
        </linearGradient>
      </defs>

      <g transform="translate(0.4 0.5) scale(0.97)">
        {/* Delicate pleopods (swimmerets) along inner arch */}
        <g stroke="#E8925A" strokeWidth="1.05" strokeLinecap="round" fill="none" opacity="0.9">
          <path d="M18.4 15.6 C 18.7 17.5, 17.9 19.0, 16.5 19.7" />
          <path d="M16.1 16.2 C 16.4 18.1, 15.6 19.6, 14.1 20.3" />
          <path d="M13.8 17.2 C 14.1 19.0, 13.3 20.5, 11.8 21.1" />
          <path d="M11.6 18.8 C 11.9 20.3, 11.2 21.6, 9.9 22.2" />
        </g>

        {/* 3-blade sculpted fanned tail (uropods + telson) */}
        <path
          d="M8.9 22.0 C 6.2 21.4, 4.1 22.1, 3.6 23.4 C 4.9 24.4, 7.0 24.1, 8.8 22.8 Z"
          fill={`url(#${bellyId})`}
          stroke="#261A14"
          strokeWidth="0.45"
        />
        <path
          d="M8.8 22.6 C 5.8 23.6, 4.0 25.4, 4.5 26.8 C 6.1 27.2, 7.9 25.5, 9.3 23.2 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.45"
        />
        <path
          d="M9.3 23.1 C 7.7 25.4, 7.5 27.6, 8.9 28.4 C 10.4 27.8, 10.8 25.4, 10.1 23.2 Z"
          fill={`url(#${bellyId})`}
          stroke="#261A14"
          strokeWidth="0.45"
        />

        {/* Tail abdominal segments (tapering upward along C-curve) */}
        <path
          d="M8.1 22.3 C 7.7 19.9, 8.1 17.6, 9.2 15.8 L 12.1 17.4 C 11.1 19.1, 10.3 21.0, 9.8 23.0 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.55"
          strokeLinejoin="round"
        />
        <path
          d="M8.9 16.5 C 9.7 14.1, 11.4 12.1, 13.7 10.9 L 15.2 15.4 C 13.6 16.0, 12.3 17.0, 11.4 18.2 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.55"
          strokeLinejoin="round"
        />
        <path
          d="M12.9 11.4 C 15.0 10.0, 17.4 9.3, 19.9 9.5 L 19.2 15.2 C 17.5 15.0, 15.8 15.4, 14.3 16.1 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.55"
          strokeLinejoin="round"
        />

        {/* Cephalothorax carapace hood + pointed upturned rostrum */}
        <path
          d="M18.6 9.6 C 21.8 9.2, 24.8 10.1, 28.5 12.1 C 26.2 13.4, 24.0 14.4, 21.8 15.6 C 20.4 15.5, 19.2 15.4, 18.2 15.4 C 18.9 13.5, 19.0 11.4, 18.6 9.6 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />

        {/* Warm amber dorsal rim highlight & fine segment creases */}
        <path
          d="M9.6 19.2 C 9.9 14.6, 13.6 10.8, 19.6 10.4 C 22.8 10.2, 25.2 11.0, 27.1 12.0"
          fill="none"
          stroke="#F7C794"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.68"
        />
        <path d="M18.9 10.2 C 19.6 12.0, 19.6 13.9, 18.9 15.4" stroke="#261A14" strokeWidth="0.65" strokeLinecap="round" />
        <path d="M14.2 11.5 C 15.0 13.0, 15.3 14.5, 14.9 15.9" stroke="#261A14" strokeWidth="0.65" strokeLinecap="round" />
        <path d="M10.4 15.0 C 11.3 16.1, 11.8 17.3, 11.7 18.5" stroke="#261A14" strokeWidth="0.65" strokeLinecap="round" />

        {/* Fine espresso eye & warm glint */}
        <circle cx="24.0" cy="11.7" r="1.25" fill="#261A14" />
        <circle cx="24.35" cy="11.35" r="0.42" fill="#FAF6F0" />

        {/* Delicate sweeping antennae */}
        <path
          d="M27.3 11.7 C 29.0 7.6, 23.6 4.0, 13.8 5.6"
          fill="none"
          stroke={`url(#${antennaId})`}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M26.2 13.1 C 29.4 11.9, 29.9 8.7, 27.6 5.9"
          fill="none"
          stroke={`url(#${antennaId})`}
          strokeWidth="0.95"
          strokeLinecap="round"
        />
      </g>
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
