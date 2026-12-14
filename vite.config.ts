import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:3000",
      "/iptv": "http://localhost:3000",
    },
  },
  build: {
    outDir: "dist/client",
    // Maps are built for a later Sentry upload (#33) but not referenced or served.
    sourcemap: "hidden",
  },
});
