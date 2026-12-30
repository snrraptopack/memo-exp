import { serve } from '@auwla/server';
import { define } from '#server/define';
import { App } from './src/App.auwla';

// Cloudflare finds a Durable Object's class among what the Worker exports.
export { Room } from '#server/storage/Room';

// Renders the app for a browser, and answers its server functions (`server/functions/`) for the
// browser and the native apps alike.
const app = serve({ define });
app.ssr(App);

export default app;
