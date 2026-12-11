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
    // The VPS has 7.7 GB shared with four live app workers. An uncapped
    // Turbopack build grew past 5 GB and was OOM-killed (4, 8 and 11 Dec 2026),
    // so the deploy never swapped in. This target makes Turbopack evict its
    // caches instead (slower build, same output). Override with
    // TURBOPACK_MEMORY_LIMIT_MB if a machine has more room.
    turbopackMemoryLimit:
      (Number(process.env.TURBOPACK_MEMORY_LIMIT_MB) || 2560) * 1024 * 1024,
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
