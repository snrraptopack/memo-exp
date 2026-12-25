import { error, serve } from '@auwla/server';
import { define } from '#server/define';
import { NoteInput, noteOf, PAYLOAD, userOf } from './server/work';
import { App } from './src/App.auwla';

const app = serve({ define });

app.get('/api/json', () => PAYLOAD);

app.get('/api/users/:id', ({ params }) => userOf(params.id!));

app.post('/api/notes', async ({ request }) => {
  const input = NoteInput.safeParse(await request.json());
  if (!input.success) return error({ message: 'Invalid' }, { status: 400 });
  return noteOf(input.data.text);
});

app.ssr(App);

export default app;
