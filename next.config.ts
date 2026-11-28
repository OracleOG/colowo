import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Bank files are uploaded through a server action (files are ~50 KB; limit is 5 MB).
    serverActions: { bodySizeLimit: "6mb" },
  },
  // PDF rendering runs in Node with its own font loading; don't bundle it.
  serverExternalPackages: ["@react-pdf/renderer"],
  // The statement PDF reads these fonts from disk at runtime (needed on Vercel).
  outputFileTracingIncludes: { "/**/statement/**": ["./assets/fonts/**"] },
};

export default nextConfig;
