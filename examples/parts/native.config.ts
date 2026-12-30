import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Parts',
  id: 'dev.auwla.parts',
  version: '1.0.0',
  background: { light: '#f3f1ec', dark: '#151413' },
  // The bar at the top goes up behind the phone's status bar.
  edgeToEdge: true,
});
