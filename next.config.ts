import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { withSentryConfig } from "@sentry/nextjs";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // Enable standalone output for Docker deployments
  output: "standalone",

  // Speed up Vercel builds by skipping linting and type checking 
  // (assuming you already check for errors locally before pushing)
  // @ts-ignore
  eslint: { ignoreDuringBuilds: true },
  // @ts-ignore
  typescript: { ignoreBuildErrors: true },

  // Production image optimization
  images: {
    // Serve photos as uploaded and keep the /_next/image resizer off (404).
    // Only the two gallery pages use it. Revisit after the Next.js upgrade.
    unoptimized: true,
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com", // Google OAuth profile pictures
      },
      {
        protocol: "https",
        hostname: "**.public.blob.vercel-storage.com", // Vercel Blob storage
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com", // curated venue photography (guest app)
      },
    ],
  },

  // Security headers are set in vercel.json for Vercel deployments
  // and via middleware for other deployments

  // Reduce bundle size by enabling tree shaking for server-only modules
  serverExternalPackages: ["bcryptjs", "razorpay", "web-push"],

  // Barrel-optimize heavy libraries so only the used exports are bundled.
  experimental: {
    // Uploads travel as base64 data-URLs through server actions (the app's
    // standard pattern — venue photos, receipts, signed contracts). The default
    // body limit is 1 MB, and base64 inflates a file by ~a third, so a single
    // 3 MB phone photo was silently failing to save. Images are now downscaled
    // client-side (see lib/images/downscale-image.ts), which is the real fix;
    // this raises the ceiling to cover multi-image batches and PDF scans, which
    // are NOT downscaled. It was held at 4 MB while the app ran on a serverless
    // platform with its own ~4.5 MB request cap; on the VPS (Apache → Next on
    // pm2) that cap is gone, and 4 MB was rejecting real uploads with 413
    // "Body exceeded 4mb limit". 12 MB covers a phone photo batch or a scan.
    serverActions: { bodySizeLimit: "12mb" },
    // middleware.ts has its own cap, 10 MB by default. Past it the request is cut
    // short and the upload fails with a 500. Keep it above the limit just set.
    proxyClientMaxBodySize: "13mb",
    // The VPS has 7.7 GB shared with four live app workers and Postgres, and
    // builds there were OOM-killed (4, 8, 11 and 23 Dec 2026; the last one held
    // 6.5 GB, swap included). `turbopackMemoryLimit` does not help: Next 16.1.6
    // accepts it and ignores it (`_memory_limit` in its turbopack_ctx.rs; a
    // 100 MB cap measured the same peak as none). These two do. Measured on a
    // 4-CPU GitHub runner: peak 7.0 GB -> 5.4 GB, about 25 s slower.
    //
    // Server source maps: nothing reads them in production (Node runs without
    // --enable-source-maps, Sentry uploads none). Development keeps them.
    ...(process.env.NODE_ENV === "production" ? { turbopackSourceMaps: false } : {}),
    // One worker instead of three to prerender pages while the compiler still
    // holds its memory. Read only by `next build`.
    cpus: 1,
    optimizePackageImports: [
      "recharts",
      "lucide-react",
      "date-fns",
      "@tanstack/react-table",
    ],

    // Client-side Router Cache: reuse already-fetched route payloads instead of
    // re-rendering on the server for every navigation. This is what makes moving
    // between pages (and back) feel instant — prefetched links and recently
    // visited pages are served from the in-memory cache. Server Actions that call
    // revalidatePath/revalidateTag still bust these entries, so mutations stay fresh.
    staleTimes: {
      dynamic: 30, // reuse a dynamic page's payload for 30s before refetching
      static: 180, // static / prefetched routes stay warm for 3 minutes
    },
  },

  // Suppress noisy static generation logs
  logging: {
    fetches: {
      fullUrl: false,
    },
  },
};

const config = withNextIntl(nextConfig);

// Sentry build plugin — applied ONLY when a DSN is configured, so a deployment
// without Sentry builds byte-for-byte as before. There is deliberately no auth
// token: source maps are not uploaded and no release is created/finalised on
// Sentry's side; the wrapper only wires the SDK into the build (instrumentation
// hooks, release-name injection when SENTRY_RELEASE / a git SHA is available).
export default process.env.NEXT_PUBLIC_SENTRY_DSN
  ? withSentryConfig(config, {
      silent: true,
      telemetry: false,
      sourcemaps: { disable: true },
      release: {
        name:
          process.env.SENTRY_RELEASE ||
          process.env.GIT_COMMIT_SHA ||
          process.env.VERCEL_GIT_COMMIT_SHA ||
          undefined,
        create: false,
        finalize: false,
      },
      disableLogger: true,
      automaticVercelMonitors: false,
      widenClientFileUpload: false,
    })
  : config;
