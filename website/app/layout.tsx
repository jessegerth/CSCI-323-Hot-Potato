import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hot Potato",
  description: "Play Hot Potato with friends and Nesso controllers.",
  icons: { icon: "/hot-potato/favicon.svg" },
};

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#171717",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className="scheme-dark">
      <body className="min-h-svh bg-canvas text-foreground">{children}</body>
    </html>
  );
}
