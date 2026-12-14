import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Screens are tested in a made-up browser (jsdom): quick enough to run with every change.
// What only a real browser shows (layout, the camera, the service worker) is in e2e/.
export default defineConfig({
  plugins: [react()],
  test: { environment: "jsdom", setupFiles: ["test/setup.ts"], include: ["test/**/*.test.{ts,tsx}"], restoreMocks: true },
});
