import type { Metadata } from "next";

/** Route metadata for the Country Guidelines, FDA Refusals Radar, and SHAPHARI calculator. */
export const metadata: Metadata = {
  title: "Country Guidelines & FDA Radar",
  description:
    "Interactive 5-jurisdiction residue and MRL threshold matrix (India CAA 75-ban, USA FDA, EU EFSA, Japan MHLW, China GACC) plus SHAPHARI pond sampling calculator.",
};

/** Layout wrapper preserving route metadata around `/guidelines`. */
export default function GuidelinesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
