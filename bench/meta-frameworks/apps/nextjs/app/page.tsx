'use client';
import { useState } from 'react';
import { addNote, getUser } from './actions';

export default function Page() {
  const [out, setOut] = useState('');
  const read = async () => setOut(JSON.stringify(await getUser('42')));
  const write = async () => setOut(JSON.stringify(await addNote({ text: ' Buy milk ' })));
  return (
    <main>
      <button id="read" onClick={read}>read</button>
      <button id="write" onClick={write}>write</button>
      <p id="out">{out}</p>
    </main>
  );
}
