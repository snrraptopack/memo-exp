'use server';
import { NoteInput, noteOf, userOf } from './work';

export async function getUser(id: string) {
  return userOf(id);
}

export async function addNote(input: { text: string }) {
  return noteOf(NoteInput.parse(input).text);
}
