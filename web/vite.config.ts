import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // A web é servida pela própria máquina do playout, na rede local: um pacote só, sem dividir, não pesa.
  build: { chunkSizeWarningLimit: 1000 },
  server: {
    port: 5300,
    host: true,
    // A API do playout ouve na 3200; em desenvolvimento a web fala com ela pelo mesmo endereço.
    proxy: { '/api': 'http://localhost:3200' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/testes/setup.ts',
    globals: true,
    css: false,
  },
});
