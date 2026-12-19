import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { rollupOptions: { output: { manualChunks: { map: ['leaflet', 'leaflet.markercluster'] } } } },
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
})
