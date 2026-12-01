import { defineConfig } from "vite";

// Cross-origin isolation is required for SharedArrayBuffer (QEMU-WASM threads).
// We set the headers in dev/preview here; static hosts use web/public/_headers.
const coiHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  root: ".",
  server: { headers: coiHeaders },
  preview: { headers: coiHeaders },
  build: { target: "es2022", outDir: "dist" },
});
