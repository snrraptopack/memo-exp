import { createFileRoute } from '@tanstack/react-router';
import { NoteInput, noteOf } from '../../work';

async function addNote({ request }: { request: Request }) {
  const input = NoteInput.safeParse(await request.json());
  if (!input.success) return Response.json({ message: 'Invalid' }, { status: 400 });
  return Response.json(noteOf(input.data.text));
}

export const Route = createFileRoute('/api/notes')({
  server: { handlers: { POST: addNote } },
});
