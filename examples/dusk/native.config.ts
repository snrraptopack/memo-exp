import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Dusk',
  id: 'dev.auwla.dusk',
  version: '1.0.0',
  icon: './icon.png',
  // What shows while the app opens. After that the page colors it itself (`theme-color` in App.auwla).
  background: { light: '#e9eefc', dark: '#0c0e22' },
  // The sky at the top goes up behind the phone's status bar.
  edgeToEdge: true,
});
