import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import optimizeLocales from "@react-aria/optimize-locales-plugin";

// In development the API runs on :3000 (pnpm --filter @foodcost/server start); Vite forwards /api to it.
export default defineConfig({
  // React Aria (@foodcost/ui) carries its own words in 34 languages: keep the ones the app is in.
  plugins: [react(), { ...optimizeLocales.vite({ locales: ["en", "nl", "fr"] }), enforce: "pre" }],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { "/api": "http://localhost:3000" } },
});
