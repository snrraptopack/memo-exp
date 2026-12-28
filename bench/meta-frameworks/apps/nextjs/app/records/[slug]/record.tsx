'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { RecordData } from '../../work';

export function Record({ record }: { record: RecordData }) {
  const [filter, setFilter] = useState('');
  const [pressed, setPressed] = useState(0);
  const shown = record.tracks.filter((track) => track.title.toLowerCase().includes(filter.toLowerCase()));
  return (
    <main>
      <h1>Listening room</h1>
      <p>{`On air: ${record.slug}`}</p>
      <input id="filter" aria-label="Search" value={filter} onChange={(event) => setFilter(event.target.value)} />
      <button id="count" onClick={() => setPressed((count) => count + 1)}>{`Pressed ${pressed}`}</button>
      <ol>
        {shown.map((track) => <li key={track.id}>{`${track.title} by ${track.artist}`}</li>)}
      </ol>
      <Link id="next" href={`/records/${record.next}`}>Next record</Link>
      <footer id="serial">{record.serial}</footer>
    </main>
  );
}
