import auwla from '@auwla/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [auwla({ clientEntry: 'main.ts', serverEntry: 'server.ts', server: 'server', runtime: 'bun', universal: true })],
});
