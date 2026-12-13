import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The shared fixtures live outside web/, in contract/examples. The alias keeps
// imports short and `fs.allow` lets the dev server read them.
const contractExamples = fileURLToPath(new URL('../contract/examples', import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@contract': contractExamples },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: { allow: ['..'] },
    // Engine mode only. In examples mode nothing calls /api.
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
});
