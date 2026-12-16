import { resolve } from "node:path";
import { defineConfig } from "vite";

// Workspace packages (`@niri-layout/core`, `@niri-layout/dom`) resolve through
// the bun workspace symlinks and export their TypeScript sources, so no alias
// and no pre-build step is needed.
// `DEMO_BASE` lets GitHub Pages build for `/niri-layout/` without changing
// local dev/preview (which stay at `/`).
const base = process.env.DEMO_BASE || "/";

export default defineConfig({
  base,
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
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
