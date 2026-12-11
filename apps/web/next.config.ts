import type { NextConfig } from "next";
const config: NextConfig = {
  // The actual package name of packages/shared (TypeScript source, consumed untranspiled).
  transpilePackages: ["@virallens/shared"],
  poweredByHeader: false,
  devIndicators: false,   // hide the Next.js dev badge (the round "N" in the corner)
  async headers() {
    const direct = process.env.NEXT_PUBLIC_API_DIRECT_ORIGIN ?? "http://localhost:4000";
    const s3 = process.env.NEXT_PUBLIC_S3_ORIGIN ?? "http://localhost:9000";
    return [{ source: "/(.*)", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""} 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${s3}; font-src 'self' data:; connect-src 'self' ${direct} ${s3}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` },
    ] }];
  },
};
export default config;
