import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.DESKTOP_STANDALONE === "1" ? "standalone" : undefined,
  serverExternalPackages: ["msedge-tts", "ws"],
  images: {
    unoptimized: true,
  },
  headers: async () => [
    {
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Service-Worker-Allowed", value: "/" },
      ],
    },
  ],
};

export default nextConfig;
