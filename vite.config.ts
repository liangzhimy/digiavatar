import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = Number(process.env.PORT || 3456);

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5178,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
        timeout: 600_000,
        proxyTimeout: 600_000,
      },
      '/media': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
      '/gnm-lab-media': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
      '/yolioku-media': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
      '/mediapipe-wasm': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
