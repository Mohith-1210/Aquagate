import type { Metadata } from "next";

/** Route metadata for the Pre-Harvest Export Audit Gate workspace. */
export const metadata: Metadata = {
  title: "Pre-Harvest Export Audit Gate",
  description:
    "Upload mandatory 5-document aquaculture pond dossiers for autonomous 4-agent residue, withdrawal, and e-PHT compliance screening.",
};

/** Layout wrapper preserving route metadata around the client `/audit` workspace. */
export default function AuditLayout({ children }: { children: React.ReactNode }) {
  return children;
}
