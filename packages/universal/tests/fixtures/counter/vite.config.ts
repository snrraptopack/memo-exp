import { universalWeb } from '@auwla/universal/web';
import auwla from '@auwla/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [auwla({
    clientEntry: 'main.ts',
    languages: [universalWeb],
  })],
});
