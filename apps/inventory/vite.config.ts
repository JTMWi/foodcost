import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served by apps/server under /inventory/. In development the API runs on :3000; Vite forwards /api to it.
export default defineConfig({
  base: "/inventory/",
  plugins: [react()],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { "/api": "http://localhost:3000" } },
});
