import type { Metadata } from "next";

/** Route metadata for the browser-local Audit History Ledger. */
export const metadata: Metadata = {
  title: "Audit History Ledger",
  description:
    "Browser-local compliance audit ledger supporting soft-delete archival recovery, JSON/CSV backups, and DPDP Act right-to-erasure controls.",
};

/** Layout wrapper preserving route metadata around `/history`. */
export default function HistoryLayout({ children }: { children: React.ReactNode }) {
  return children;
}
