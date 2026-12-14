import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'auwla-website-v2',
    entrypoint: './server.ts',
    compatibilityDate: '2026-10-01',
    compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
  },
});
