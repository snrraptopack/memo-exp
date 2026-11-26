import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    auwla({
      clientEntry: 'entry.ts',
    }),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
