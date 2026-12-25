/**
 * The Auwla application measured: the routes every server here has, and the same reads and writes
 * as server functions, registered as the compiler's registry registers them
 * (`packages/compiler/src/server/registry.ts`).
 */
import { createDefine, error, serve } from '@auwla/server';
import { createServerFunctionRoutes, type ServerRoute } from '@auwla/server/router';
import { z } from 'zod';
import { NoteInput, noteOf, PAYLOAD, storedUser, TEXT, userOf } from './work';

interface State { user?: string }

const define = createDefine<State>();
const app = serve({ define, state: () => ({}) });

const readUser = define.middleware((context, next) => {
  context.state.user = context.request.headers.get('x-user') ?? undefined;
  return next();
});
const requireUser = define.middleware((context, next) => {
  if (context.state.user === undefined) return error({ message: 'Sign in' }, { status: 401 });
  return next();
});

app.get('/text', () => TEXT);
app.get('/json', () => PAYLOAD);
app.get('/users/:id', (context) => userOf(context.params.id));
app.get('/stored/:id', async (context) => storedUser(context.params.id));
app.get('/private', readUser, requireUser, (context) => ({ user: context.state.user }));
app.post('/notes', async (context) => {
  const input = NoteInput.safeParse(await context.request.json());
  if (!input.success) return error({ message: 'Invalid note' }, { status: 400 });
  return noteOf(input.data.text);
});

const getUser = define.function({ async get(_context, id: string) { return userOf(id); } });
const addNote = define.function({
  input: z.object({ text: z.string().trim().min(1) }),
  async post(_context, { text }) { return noteOf(text); },
});
const getPrivate = define.function({
  middleware: [readUser, requireUser],
  async get({ state }) { return { user: state.user }; },
});

const getStored = define.function({ async get(_context, id: string) { return storedUser(id); } });
const getLive = define.function({
  async get(_context, id: string) { return storedUser(id); },
  live: (_context, id: string) => ['user', id],
});
const saveUser = define.function({
  async post(_context, id: string) { return storedUser(id); },
  updates: (_context, id: string) => ['user', id],
});

const route = (name: string, definition: object, parameters: readonly object[], schemaInput = false) => ({
  ...definition, id: `bench/${name}`, path: `/_fn/bench/${name}`, parameters, schemaInput,
});
const ID = [{ name: 'id', optional: false, queryKind: 'string' }];
export const functions = createServerFunctionRoutes([
  route('getUser', getUser, ID),
  route('addNote', addNote, [{ name: 'input', optional: false }], true),
  route('getPrivate', getPrivate, []),
  route('getStored', getStored, ID),
  route('getLive', getLive, ID),
  route('saveUser', saveUser, ID),
] as never);
(app as unknown as { installServerFunctions(routes: readonly ServerRoute[]): void }).installServerFunctions(functions as never);

export default app;
