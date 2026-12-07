import { defineConfig } from "vite";
// Emit .cjs: package.json is type:module, so a CommonJS main.js would load as ESM.
export default defineConfig({
  build: {
    lib: { entry: "src/main.ts", formats: ["cjs"], fileName: () => "main.cjs" },
    rollupOptions: { external: ["electron"] },
  },
});
