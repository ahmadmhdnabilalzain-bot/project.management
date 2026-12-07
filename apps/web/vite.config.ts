import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Dev ports are fixed: the Keycloak dev realm only allows these redirect URIs. */
const WEB_DEV_PORT = 5173;
const API_DEV_ORIGIN = 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: WEB_DEV_PORT,
    strictPort: true,
    proxy: {
      // The browser calls `/api/health`; the API serves `/health`. Same origin, so no CORS in dev.
      '/api': {
        target: API_DEV_ORIGIN,
        changeOrigin: false,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    // Source maps are emitted for error tooling but not linked from the bundle.
    sourcemap: 'hidden',
    // The enforced guard is the gzip budget in scripts/check-bundle-budget.mjs, not Vite's raw-size hint.
    chunkSizeWarningLimit: 700,
  },
});
