import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" so the built preview works from any folder (an artifact, a file share).
export default defineConfig({ base: "./", plugins: [react()], build: { assetsInlineLimit: 0 } });
