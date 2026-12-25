import { z } from 'zod';
import { command, query } from '$app/server';
import { NoteInput, noteOf, userOf } from '../work';

export const getUser = query(z.string(), async (id) => userOf(id));
export const addNote = command(NoteInput, async ({ text }) => noteOf(text));
