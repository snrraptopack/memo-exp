import type { APIEvent } from '@solidjs/start/server';
import { NoteInput, noteOf } from '../../work';

export const POST = async ({ request }: APIEvent) => {
  const input = NoteInput.safeParse(await request.json());
  if (!input.success) return Response.json({ message: 'Invalid' }, { status: 400 });
  return Response.json(noteOf(input.data.text));
};
