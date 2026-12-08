import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the API runs on :3000 (pnpm --filter @foodcost/server start); Vite forwards /api to it.
export default defineConfig({
  plugins: [react()],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { "/api": "http://localhost:3000" } },
});
