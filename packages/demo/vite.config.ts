import { resolve } from "node:path";
import { defineConfig } from "vite";

// Workspace packages resolve through bun workspace symlinks. Production builds
// use package exports `import` -> dist (root `demo:build` runs `bun run build`
// first); Vite dev uses the `development` condition -> TypeScript sources.
// `DEMO_BASE` lets GitHub Pages build for `/niri-layout/` without changing
// local dev/preview (which stay at `/`).
const base = process.env.DEMO_BASE || "/";
const host = process.env.DEMO_HOST || undefined;
const allowedHosts: true | string[] | undefined = process.env.DEMO_ALLOWED_HOSTS
  ? process.env.DEMO_ALLOWED_HOSTS === "true"
    ? true
    : process.env.DEMO_ALLOWED_HOSTS.split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
  : undefined;

export default defineConfig({
  base,
  server: {
    port: 5173,
    strictPort: true,
    ...(host ? { host } : {}),
    ...(allowedHosts !== undefined ? { allowedHosts } : {}),
  },
  preview: {
    port: 4173,
    strictPort: true,
    ...(host ? { host } : {}),
    ...(allowedHosts !== undefined ? { allowedHosts } : {}),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: true,
    // perf.html is the measurement harness used by `bun run perf`.
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        perf: resolve(import.meta.dirname, "perf.html"),
        popout: resolve(import.meta.dirname, "popout.html"),
      },
    },
  },
});
