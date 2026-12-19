import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Landing page prototypes - pair pad",
  robots: { index: false, follow: false },
};

export default function PrototypeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
