import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  headers: async () => [{
    source: "/:path*",
    headers: [
      // Other sites must not be able to show this one inside theirs and steer clicks.
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ],
  }],
};

export default nextConfig;
