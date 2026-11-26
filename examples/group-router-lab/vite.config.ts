import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [auwla({ clientEntry: 'main.ts' })],
});
