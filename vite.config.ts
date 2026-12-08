import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Eén build, twee pagina's: de app (host/operator/punten/aanwezigheid) en de beamer.
export default defineConfig({
  plugins: [react()],
  // Echte sleutels staan buiten de repo: in de map één niveau boven de projectmap.
  envDir: '..',
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        presenter: fileURLToPath(new URL('./presenter.html', import.meta.url)),
      },
    },
  },
  server: { host: '0.0.0.0' },
  optimizeDeps: { exclude: ['lucide-react'] },
});
