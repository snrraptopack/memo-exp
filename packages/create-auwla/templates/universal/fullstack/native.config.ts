import { defineNative } from '@auwla/universal/config';

// What the desktop and phone apps need to be told besides. Anyone can read what is in a released
// app, so no passwords or API keys here.
export default defineNative({
  // The name under the app's icon.
  name: 'auwla-app',
  // Behind the phone's status and navigation bars, and while the app opens.
  background: { light: '#f6f6f3', dark: '#0e0e10' },

  // For a release (`npx auwla android --release`):
  // id: 'com.yourcompany.myapp',
  // version: '1.0.0',
  // icon: './icon.png',
  // server: 'https://api.yourapp.com',
});
