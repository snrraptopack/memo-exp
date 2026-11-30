import { serve } from '@auwla/server';
import { App } from './src/App.auwla';
import { define } from './server/define';

const app = serve({ define });

app.ssr(App);

export default app;
