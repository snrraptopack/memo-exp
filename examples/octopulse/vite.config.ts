import { defineConfig } from 'vite';
import auwla from '@auwla/vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  server: {
    forwardConsole: true,
  },
  plugins: [
    tailwindcss(),
    auwla({
      clientEntry: 'src/main.ts',
    }),
  ],
});
