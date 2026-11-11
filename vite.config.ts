import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    // In dev, the API is served by the Node server (npm run dev:server)
    proxy: { "/api": "http://localhost:3000" },
  },
});
