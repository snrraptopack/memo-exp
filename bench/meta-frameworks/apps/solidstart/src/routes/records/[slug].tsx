import { A, createAsync, query, useParams, type RouteDefinition } from '@solidjs/router';
import { createMemo, createSignal, For, Show } from 'solid-js';
import { recordOf } from '../../work';

const getRecord = query(async (slug: string) => {
  'use server';
  return recordOf(slug);
}, 'record');

export const route = {
  preload: ({ params }) => getRecord(params.slug!),
} satisfies RouteDefinition;

export default function Record() {
  const params = useParams();
  const record = createAsync(() => getRecord(params.slug!));
  const [filter, setFilter] = createSignal('');
  const [pressed, setPressed] = createSignal(0);
  const shown = createMemo(() => record()?.tracks.filter((track) => track.title.toLowerCase().includes(filter().toLowerCase())));
  return (
    <Show when={record()}>
      {(record) => (
        <main>
          <h1>Listening room</h1>
          <p>{`On air: ${record().slug}`}</p>
          <input id="filter" aria-label="Search" value={filter()} onInput={(event) => setFilter(event.currentTarget.value)} />
          <button id="count" onClick={() => setPressed((count) => count + 1)}>{`Pressed ${pressed()}`}</button>
          <ol>
            <For each={shown()}>{(track) => <li>{`${track.title} by ${track.artist}`}</li>}</For>
          </ol>
          <A id="next" href={`/records/${record().next}`}>Next record</A>
          <footer id="serial">{record().serial}</footer>
        </main>
      )}
    </Show>
  );
}
