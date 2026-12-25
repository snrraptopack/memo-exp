/**
 * Starts one of the servers measured, on the port in `PORT`: `bun serve.ts elysia`.
 *
 * - `bun` and `node` are the runtime with no framework: the most any framework could do.
 * - `auwla` is the application alone, `Bun.serve({ fetch: app.fetch })`.
 * - `auwla-host` is what `auwla build` writes and `auwla start` runs, for the runtime it is started
 *   with: the module `hostEntryModule` makes, written to `out/` by `run.ts`.
 */
import { NoteInput, noteOf, PAYLOAD, storedUser, TEXT, userOf } from './work';

const port = Number(process.env.PORT);
const name = process.argv[2];

async function plain(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === 'POST' && pathname === '/notes') {
    const input = NoteInput.safeParse(await request.json());
    return input.success ? Response.json(noteOf(input.data.text)) : Response.json({ message: 'Invalid note' }, { status: 400 });
  }
  if (pathname === '/text') return new Response(TEXT);
  if (pathname === '/json') return Response.json(PAYLOAD);
  if (pathname.startsWith('/users/')) return Response.json(userOf(pathname.slice(7)));
  if (pathname.startsWith('/stored/')) return Response.json(await storedUser(pathname.slice(8)));
  if (pathname === '/private') {
    const user = request.headers.get('x-user');
    return user === null ? Response.json({ message: 'Sign in' }, { status: 401 }) : Response.json({ user });
  }
  return new Response('Not Found', { status: 404 });
}

if (name === 'bun') {
  Bun.serve({ port, fetch: plain });
} else if (name === 'elysia') {
  const { Elysia } = await import('elysia');
  new Elysia()
    .get('/text', () => TEXT)
    .get('/json', () => PAYLOAD)
    .get('/users/:id', ({ params }) => userOf(params.id))
    .get('/stored/:id', async ({ params }) => storedUser(params.id))
    .derive({ as: 'scoped' }, ({ headers }) => ({ user: headers['x-user'] }))
    .get('/private', ({ user }) => ({ user }), {
      beforeHandle: ({ user, status }) => (user === undefined ? status(401, { message: 'Sign in' }) : undefined),
    })
    .post('/notes', ({ body }) => noteOf(body.text), { body: NoteInput })
    .listen(port);
} else if (name === 'hono') {
  const { Hono } = await import('hono');
  const app = new Hono<{ Variables: { user: string | undefined } }>();
  app.get('/text', (context) => context.text(TEXT));
  app.get('/json', (context) => context.json(PAYLOAD));
  app.get('/users/:id', (context) => context.json(userOf(context.req.param('id'))));
  app.get('/stored/:id', async (context) => context.json(await storedUser(context.req.param('id'))));
  app.get(
    '/private',
    async (context, next) => { context.set('user', context.req.header('x-user')); await next(); },
    async (context, next) => { if (context.get('user') === undefined) return context.json({ message: 'Sign in' }, 401); await next(); },
    (context) => context.json({ user: context.get('user') }),
  );
  app.post('/notes', async (context) => {
    const input = NoteInput.safeParse(await context.req.json());
    return input.success ? context.json(noteOf(input.data.text)) : context.json({ message: 'Invalid note' }, 400);
  });
  Bun.serve({ port, fetch: app.fetch });
} else if (name === 'auwla') {
  const { default: app } = await import('./app');
  Bun.serve({ port, fetch: (request) => app.fetch(request) });
} else {
  throw new TypeError(`No server named '${name}'`);
}
