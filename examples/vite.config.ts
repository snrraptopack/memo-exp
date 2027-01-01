/** Serves the small examples, each at a URL of its own (`/hacker-news/`, `/todo/`). */
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  server: {
    forwardConsole: true,
  },
  plugins: [
    auwla({
      // `example:build` builds this one; `example:dev` serves each at its own URL.
      clientEntry: process.env.AUWLA_EXAMPLE ?? 'hacker-news/main.ts',
    }),
  ],
});
