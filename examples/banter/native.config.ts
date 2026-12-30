import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'Banter',
  id: 'dev.auwla.banter',
  version: '1.0.0',
  icon: './icon.png',
  background: '#0d1512',
  // The headers go up behind the phone's status bar (src/pages/).
  edgeToEdge: true,
  // Where `bun run deploy` put the server. A release needs it: put yours here.
  // server: 'https://banter.your-name.workers.dev',
});
