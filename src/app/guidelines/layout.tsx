import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Country Guidelines & FDA Radar",
  description:
    "Interactive 5-jurisdiction residue and MRL threshold matrix (India CAA 75-ban, USA FDA, EU EFSA, Japan MHLW, China GACC) plus SHAPHARI pond sampling calculator.",
};

export default function GuidelinesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
