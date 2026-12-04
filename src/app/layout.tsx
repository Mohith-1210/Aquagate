import type { Metadata } from "next";
import { Instrument_Serif, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { MaintenanceGate } from "@/components/MaintenanceGate";
import "./globals.css";

const instrumentSerif = Instrument_Serif({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
});

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-body",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "AquaGate — Pre-Harvest Shrimp Export Compliance Auditor",
  description:
    "Autonomous pre-harvest antibiotic-residue and MPEDA/SHAPHARI export-lot compliance gate for seafood export quality managers.",
};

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
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=block"
          rel="stylesheet"
        />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-full bg-surface text-on-surface font-body antialiased overflow-x-hidden selection:bg-terracotta/20 selection:text-espresso"
      >
        <MaintenanceGate initialMaintenance={process.env.NEXT_PUBLIC_MAINTENANCE_MODE === "true"}>
          {children}
        </MaintenanceGate>
      </body>
    </html>
  );
}
