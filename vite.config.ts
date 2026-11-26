import path from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `base: './'`: relative asset URLs, so the build works under a GitHub Pages project path
// (https://<org>.github.io/<repo>/), on any static host, or from a local mirror.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: { sourcemap: true, chunkSizeWarningLimit: 2000 },
});
