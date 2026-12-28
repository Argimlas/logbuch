import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  // Same port as devUrl in app/tauri.conf.json.
  server: { port: 40175, strictPort: true },
});
