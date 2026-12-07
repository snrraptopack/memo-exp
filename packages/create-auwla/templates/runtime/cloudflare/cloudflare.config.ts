import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'auwla-app',
    entrypoint: './server.ts',
    compatibilityDate: '2026-10-01',
    compatibilityFlags: ['nodejs_compat'],
    env: {
      NOTES: bindings.kv(),
    },
  },
});
