export default defineEventHandler(async (event) => {
  const input = NoteInput.safeParse(await readBody(event));
  if (!input.success) throw createError({ statusCode: 400, message: 'Invalid' });
  return noteOf(input.data.text);
});
