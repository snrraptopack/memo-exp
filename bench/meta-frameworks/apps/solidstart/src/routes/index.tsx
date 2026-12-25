import { createSignal } from 'solid-js';
import { addNote, getUser } from '../calls';

export default function Home() {
  const [out, setOut] = createSignal('');
  const read = async () => setOut(JSON.stringify(await getUser('42')));
  const write = async () => setOut(JSON.stringify(await addNote({ text: ' Buy milk ' })));
  return (
    <main>
      <button id="read" onClick={read}>read</button>
      <button id="write" onClick={write}>write</button>
      <p id="out">{out()}</p>
    </main>
  );
}
