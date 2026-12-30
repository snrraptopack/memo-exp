import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Ride',
  id: 'dev.auwla.ride',
  version: '1.0.0',
  icon: 'public/icon-512.png',
  background: { light: '#e8eefc', dark: '#1b2130' },
  // The page's own ground goes up behind the clock.
  edgeToEdge: true,
});
