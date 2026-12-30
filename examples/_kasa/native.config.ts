import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Kasa',
  id: 'dev.snrraptopack.kasa',
  version: '0.1.0',
  icon: 'public/icon-512.png',
  edgeToEdge:true,
  // The deployed app, for testing on this PC and for a released build.
  server: {
    development: 'https://kasa.snrraptopack.workers.dev',
    release: 'https://kasa.snrraptopack.workers.dev',
  },
  background: { light: '#ffffff', dark: '#10141d' },
});
