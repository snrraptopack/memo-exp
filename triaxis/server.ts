import { serve } from '@memoized-dom/server';
import { define, emptyRequestState } from './server/define';
import { databaseIsReady } from './server/database';
import { protectPageResponses } from './server/http/responses';
import { App } from './src/App.auwla';

const app = serve({ define, state: emptyRequestState });

app.get('/healthz', () => Response.json({ ok: true }, {
  headers: { 'Cache-Control': 'no-store' },
}));

app.get('/readyz', async () => {
  const ready = await databaseIsReady();

  return Response.json({ ok: ready }, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
});

app.use(protectPageResponses);
app.ssr(App);

export default app;
