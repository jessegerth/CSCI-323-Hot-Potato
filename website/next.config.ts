import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.HOT_POTATO_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  async redirects() {
    return [
      { source: "/hot-potato", destination: "/", permanent: true },
      { source: "/hot-potato/", destination: "/", permanent: true },
    ];
  },
  async headers() {
    return [{
      source: "/nesso-files/wifi",
      headers: [
        { key: "Permissions-Policy", value: "serial=(self)" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    }];
  },
};

export default nextConfig;
