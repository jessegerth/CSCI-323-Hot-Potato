import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Hot Potato",
  description: "Play Hot Potato with friends and Nesso controllers.",
  icons: { icon: "/hot-potato/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <html lang="en"><head>
    <meta name="theme-color" content="#171717" />
    <link rel="stylesheet" href="/hot-potato/game.css" />
    <link rel="stylesheet" href="/hot-potato/website.css?v=3" />
    <link rel="stylesheet" href="/nesso-files/installer.css" />
  </head><body>{children}</body></html>;
}
