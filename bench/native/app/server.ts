import { serve } from '@auwla/server';
import { define } from '#server/define';
import { App } from './App.auwla';

const app = serve({ define });
app.ssr(App);
export default app;
