import { useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { NoteInput, noteOf, userOf } from '../work';

const getUser = createServerFn({ method: 'GET' })
  .validator((id: string) => id)
  .handler(async ({ data }) => userOf(data));

const addNote = createServerFn({ method: 'POST' })
  .validator(NoteInput)
  .handler(async ({ data }) => noteOf(data.text));

export const Route = createFileRoute('/')({ component: Home });

function Home() {
  const [out, setOut] = useState('');
  const read = async () => setOut(JSON.stringify(await getUser({ data: '42' })));
  const write = async () => setOut(JSON.stringify(await addNote({ data: { text: ' Buy milk ' } })));
  return (
    <main>
      <button id="read" onClick={read}>read</button>
      <button id="write" onClick={write}>write</button>
      <p id="out">{out}</p>
    </main>
  );
}
