import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { readFileSync } from "fs";

const appVersion: string = JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")).version;

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(async () => ({
  // The Linux server serves the panel under a random base path (/<path>/),
  // so the web build must load its assets relative to index.html.
  base: process.env.VITE_RUNTIME_MODE === "web" ? "./" : "/",
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**", "**/probe/**"],
    },
  },
}));
