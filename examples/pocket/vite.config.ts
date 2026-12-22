import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      // The app runs in a desktop window and on a phone too: `auwla build` also writes its
      // native bundle, `dist/native/app.bundle`.
      universal: true,
    }),
  ],
});
