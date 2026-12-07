import { defineConfig } from "vite";
// Emit .cjs: package.json is type:module, so a CommonJS preload.js would load as ESM.
export default defineConfig({
  build: {
    rollupOptions: { external: ["electron"], output: { format: "cjs", entryFileNames: "[name].cjs" } },
  },
});
