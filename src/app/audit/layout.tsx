import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pre-Harvest Export Audit Gate",
  description:
    "Upload mandatory 5-document aquaculture pond dossiers for autonomous 4-agent residue, withdrawal, and e-PHT compliance screening.",
};

export default function AuditLayout({ children }: { children: React.ReactNode }) {
  return children;
}
