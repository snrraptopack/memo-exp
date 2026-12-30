import { serve } from '@auwla/server';
import { define } from '#server/define';
import { App } from './src/App.auwla';

// Renders the app for a browser, and answers its server functions (`server/functions/`) for a
// browser and the native apps alike.
const app = serve({ define });
app.ssr(App);

export default app;
