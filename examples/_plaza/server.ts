import { serve } from '@auwla/server';
import { define } from '#server/define';
import { App } from './src/App.auwla';

// Renders the app on the server and answers its server functions (`server/functions/`).
const app = serve({ define });
app.ssr(App);

export default app;
