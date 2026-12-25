import { NoteInput, noteOf } from '../../work';

export async function POST(request: Request) {
  const input = NoteInput.safeParse(await request.json());
  if (!input.success) return Response.json({ message: 'Invalid' }, { status: 400 });
  return Response.json(noteOf(input.data.text));
}
