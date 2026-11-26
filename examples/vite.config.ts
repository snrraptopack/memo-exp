/**
 * Builds the authored refs graph through the public auwla Vite adapter.
 */
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  server: {
    forwardConsole: true,
  },
  plugins: [
    auwla({
      // Select an example graph without editing this file:
      //   AUWLA_EXAMPLE=workspace/main.ts bun run example:workspace
      // Defaults to the workspace example; each example also serves its own
      // graph when visited directly (e.g. /hacker-news/).
      clientEntry: process.env.AUWLA_EXAMPLE ?? 'workspace/main.ts',
    }),
  ],
});
