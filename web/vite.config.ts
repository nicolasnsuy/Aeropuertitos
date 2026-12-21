import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Fase 35: three y react salen en chunks de proveedor con su
        // propio hash. No baja el total de bytes (es el mismo codigo),
        // pero el navegador los cachea entre despliegues: las fases
        // cambian el codigo de la app, no three, y hasta ahora cada
        // push obligaba a bajar el bundle entero (~1 MB) de nuevo.
        manualChunks: {
          "vendor-three": ["three"],
          "vendor-react": ["react", "react-dom"],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8080",
      "/geometry": "http://localhost:8080",
    },
  },
});
