import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    auwla({
      clientEntry: 'entry.ts',
    }),
  ],
  server: {
    port: 5174,
    strictPort: true,
    forwardConsole: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
