import type { Metadata } from "next";

/** Route metadata for the standalone Compliance Certificate Verifier (`/verify`). */
export const metadata: Metadata = {
  title: "Verify Certificate",
  description:
    "Independently verify AquaGate HMAC-SHA256 compliance certificates and browser-hash original 5-document source dossiers without server uploads.",
};

/** Layout wrapper preserving route metadata around `/verify`. */
export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
