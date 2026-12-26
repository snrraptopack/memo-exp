import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Pixel Plaza',
  id: 'dev.snrraptopack.plaza',
  version: '0.1.0',
  icon: 'public/icon-512.png',
  // The deployed app, for testing on this PC and for a released build.
  server: {
    development: 'https://pixel-plaza.snrraptopack.workers.dev',
    release: 'https://pixel-plaza.snrraptopack.workers.dev',
  },
  background: '#f6f0e4',
});
