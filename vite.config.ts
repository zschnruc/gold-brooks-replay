import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

/**
 * Build config for the single-file replay / paper-trading / drawing app.
 * Output: dist-standalone/index.html + one JS chunk + one CSS file, which
 * scripts/build-standalone.mjs then inlines into gold-brooks-replay.html.
 */
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "dist-standalone",
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      input: resolve(__dirname, "index.html"),
      output: {
        inlineDynamicImports: true,
        entryFileNames: "assets/app.js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
});
