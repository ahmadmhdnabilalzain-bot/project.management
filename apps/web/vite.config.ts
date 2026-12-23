import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { clientFolder } from './vite-plugins/client-folder';
import { pdfjsAssets } from './vite-plugins/pdfjs-assets';
import { pdfjsSizeLimits } from './vite-plugins/pdfjs-size-limits';
import { showcase } from './vite-plugins/showcase';

/** Dev ports are fixed: the Keycloak dev realm only allows these redirect URIs. */
const WEB_DEV_PORT = 5173;
const API_DEV_ORIGIN = 'http://127.0.0.1:3000';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => ({
  // A second dev server (the end-to-end suite's demo one) names a cache of its own.
  cacheDir: process.env['VITE_CACHE_DIR'] ?? 'node_modules/.vite',
  // The client folder first: it edits the stylesheet before Tailwind compiles it.
  plugins: [
    clientFolder(),
    showcase(loadEnv(mode, ROOT, 'VITE_')['VITE_DEPLOYMENT_PROFILE'] === 'demo'),
    react(),
    tailwindcss(),
    pdfjsAssets(),
    pdfjsSizeLimits(),
  ],
  // A worker is a build of its own, with its own plugins.
  worker: { plugins: () => [pdfjsSizeLimits()] },
  // Imported only by a lazy chunk, so the dev server would otherwise find it late and reload.
  optimizeDeps: { include: ['pdfjs-dist'] },
  server: {
    host: '127.0.0.1',
    port: WEB_DEV_PORT,
    strictPort: true,
    proxy: {
      // The API serves every route under /api itself, so the path is forwarded unchanged.
      // Same origin, so no CORS in dev.
      '/api': {
        target: API_DEV_ORIGIN,
        changeOrigin: false,
      },
    },
  },
  build: {
    // Source maps are emitted for error tooling but not linked from the bundle.
    sourcemap: 'hidden',
    // The enforced guard is the gzip budget in scripts/check-bundle-budget.mjs, not Vite's raw-size hint.
    chunkSizeWarningLimit: 700,
  },
}));
