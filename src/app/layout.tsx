import type { Metadata } from "next";
import { Instrument_Serif, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { MaintenanceGate } from "@/components/MaintenanceGate";
import "./globals.css";

const instrumentSerif = Instrument_Serif({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  display: "swap",
  preload: true,
});

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-body",
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  display: "swap",
  preload: true,
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  preload: true,
});

/** Application-wide Next.js metadata defaults and title template. */
export const metadata: Metadata = {
  title: {
    default: "AquaGate — Pre-Harvest Shrimp Export Compliance Auditor",
    template: "%s | AquaGate",
  },
  description:
    "Autonomous pre-harvest antibiotic-residue and MPEDA/SHAPHARI export-lot compliance gate for seafood export quality managers.",
};

/** Root HTML shell loading Editorial typography variables and maintenance/skip-link scaffolding. */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${instrumentSerif.variable} ${plusJakartaSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <head>
        <meta name="darkreader-lock" />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-full bg-surface text-on-surface font-body antialiased overflow-x-hidden selection:bg-terracotta/20 selection:text-espresso"
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-full focus:bg-[#261A14] focus:text-[#FAF6F0] focus:font-label focus:text-label-sm focus:outline-2 focus:outline-[#D95D39] focus:outline-offset-2"
        >
          Skip to main content
        </a>
        <MaintenanceGate initialMaintenance={process.env.NEXT_PUBLIC_MAINTENANCE_MODE === "true"}>
          {children}
        </MaintenanceGate>
      </body>
    </html>
  );
}
