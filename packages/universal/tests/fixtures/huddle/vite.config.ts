import { universalWeb } from '@auwla/universal/web';
import auwla from '@auwla/vite';
import { defineConfig } from 'vite';

// The web build: rendered on the server, which also answers the server functions the desktop and
// phone apps call (`server.ts`).
export default defineConfig({
  root: import.meta.dirname,
  appType: 'custom',
  plugins: [auwla({
    clientEntry: 'main.ts',
    serverEntry: 'server.ts',
    server: 'server',
    runtime: 'bun',
    languages: [universalWeb],
  })],
});
