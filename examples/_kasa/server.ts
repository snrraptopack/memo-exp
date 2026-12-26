import { error, serve } from '@auwla/server';
import { define } from '#server/define';
import { readSession } from '#server/session';
import { App } from './src/App.auwla';

// The Worker: renders the app, answers its server functions (`server/functions/`) and serves
// uploaded files from R2.
const app = serve({ define, state: () => ({}) });

app.use(readSession);

const requireSession = define.middleware((context, next) => {
  if (context.state.session === undefined) {
    return error({ message: 'Sign in to continue.' }, { status: 401 });
  }
  return next();
});

app.get('/media/:key', requireSession, async (context) => {
  const object = await context.services.kasa.getFile(context.params.key);
  if (object === null) {
    return new Response('Not found', { status: 404 });
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  // Keys never change content, so browsers can keep files. `private` keeps them out of shared caches.
  headers.set('cache-control', 'private, max-age=31536000, immutable');
  return new Response(object.body, { headers });
});

app.ssr(App);

export default app;
