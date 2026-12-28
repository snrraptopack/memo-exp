import { useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { recordOf } from '../work';

const getRecord = createServerFn({ method: 'GET' })
  .validator((slug: string) => slug)
  .handler(async ({ data }) => recordOf(data));

export const Route = createFileRoute('/records/$slug')({
  loader: ({ params }) => getRecord({ data: params.slug }),
  component: Record,
});

function Record() {
  const record = Route.useLoaderData();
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
      <Link id="next" to="/records/$slug" params={{ slug: record.next }}>Next record</Link>
      <footer id="serial">{record.serial}</footer>
    </main>
  );
}
