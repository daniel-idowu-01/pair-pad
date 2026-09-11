import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SessionProvider } from "next-auth/react";
import { auth } from "@/auth";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "pair pad - Collaborative Code Editor",
  description: "Real-time collaborative code editor with live sandboxed execution.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const session = await auth();

  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        {/* Reveal.tsx fades sections in via JS (IntersectionObserver) - without
            JS that "visible" class never gets added, so .reveal's opacity: 0
            would hide that content permanently. This is the whole app's only
            no-JS fallback, since everything else here (rooms, auth) requires
            JS regardless - it just keeps a JS-disabled visit from hiding
            real content. */}
        <noscript>
          <style>{`.reveal { opacity: 1 !important; transform: none !important; }`}</style>
        </noscript>
        <SessionProvider session={session}>{children}</SessionProvider>
      </body>
    </html>
  );
}
