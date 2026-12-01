import auwla from '@auwla/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [auwla({ clientEntry: 'src/main.ts' })],
});
