import { serve } from '@auwla/server';
import { App } from './src/App.auwla';
import { compileRequest } from './server/compile-preview';
import { define } from './server/define';

const app = serve({
  define,
  maxBodySize: '32kb',
  maxLiveSessions: 256,
});

app.post('/api/playground/compile', ({ request }) => compileRequest(request));
app.ssr(App);

export default app;
