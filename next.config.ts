import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets a phone open the dev server by its LAN address, or by the address from npm run phone-link.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*", "*.lhr.life", "*.lhr.rocks", "*.lhr.pro"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
