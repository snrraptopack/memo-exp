import { json } from '@sveltejs/kit';
import { NoteInput, noteOf } from '../../../work';

export const POST = async ({ request }: { request: Request }) => {
  const input = NoteInput.safeParse(await request.json());
  if (!input.success) return json({ message: 'Invalid' }, { status: 400 });
  return json(noteOf(input.data.text));
};
