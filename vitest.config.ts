import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    // Only run our unit tests (pure logic). We deliberately scope to
    // *.test.ts so vitest doesn't try to load Next/React server files.
    include: ["src/**/*.test.ts"],
    environment: "node",
    // next-auth imports "next/server" without the extension Node's own loader
    // needs, so any test that loads it fails before a single test runs. Going
    // through Vite instead resolves it the way the Next build does.
    server: { deps: { inline: ["next-auth"] } },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // `import "server-only"` is a marker Next resolves itself at build time;
      // it is not an installed package, so without this any test that loads a
      // file importing it fails before a single test runs.
      "server-only": path.resolve(__dirname, "./node_modules/next/dist/compiled/server-only/empty.js"),
    },
  },
});
