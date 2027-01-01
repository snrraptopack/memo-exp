/**
 * What goes over the network when an object is edited that a request reads from (`retainSourceValue`,
 * `data/src/source-scope.ts`). `tests/cases/sources.edited-inputs.test.ts` has what the page shows.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { click, closePages, openPage, settled, startPages } from '../../../tests/harness/page';
import { requestedUrls, respond } from '../../../tests/harness/requests';

beforeEach(startPages);
afterEach(closePages);

const page = (declared: string, edits: Readonly<Record<string, string>>) => openPage('edited', {
  './App.tsx': `
    import { $fetch, $read } from '@auwla/data';
    const load = (at) => $fetch('/rows/' + at);
    const read = async (at) => { (globalThis.reads ??= []).push(at); return { title: at }; };
    export function App() {
      let filter = { page: 1, on: true, note: '', tags: ['a'] };
      ${declared}
      return <main>
        ${Object.entries(edits).map(([id, edit]) => `<a id="${id}" onClick={() => { ${edit}; }} />`).join('\n')}
        <p>{rows.title}</p><i>{filter.note}</i>
      </main>;
    }`,
});

it('asks once for each address, and not for an edit of what the request does not read', async () => {
  const host = await page('const rows = load(filter.page);', { note: "filter.note += 'x'", next: 'filter.page++', same: 'filter.page = filter.page' });
  respond('/rows/1', { title: 'one' });
  await settled();
  await click(host, '#note');
  await click(host, '#same');
  expect(host.textContent).toBe('onex');
  expect(requestedUrls()).toEqual(['/rows/1']);

  await click(host, '#next');
  expect(host.textContent).toBe('onex');
  respond('/rows/2', { title: 'two' });
  await settled();
  await click(host, '#note');
  expect(host.textContent).toBe('twoxx');
  expect(requestedUrls()).toEqual(['/rows/1', '/rows/2']);
});

it('asks once for two edits in one listener', async () => {
  const host = await page('const rows = load(filter.tags.join() + filter.page);', { both: "filter.page = 2; filter.tags.push('b')" });
  respond('/rows/a1', { title: 'one' });
  await settled();
  await click(host, '#both');
  expect(requestedUrls()).toEqual(['/rows/a1', '/rows/a,b2']);
});

it('reads a promise again for an edit of what it is made from, and for no other', async () => {
  const reads: number[] = [];
  (globalThis as { reads?: number[] }).reads = reads;
  const host = await page('const rows = $read(read(filter.page));', { note: "filter.note += 'x'", next: 'filter.page++' });
  await settled();
  await click(host, '#note');
  expect(reads).toEqual([1]);
  await click(host, '#next');
  await settled();
  expect(reads).toEqual([1, 2]);
  expect(host.textContent).toBe('2x');
});

it('follows the side that a condition takes', async () => {
  const host = await page("const rows = load(filter.on ? filter.page : filter.tags.length + 10);", {
    next: 'filter.page++', tag: "filter.tags.push('b')", off: 'filter.on = false',
  });
  respond('/rows/1', { title: 'one' });
  await settled();
  await click(host, '#tag');
  expect(requestedUrls()).toEqual(['/rows/1']);
  await click(host, '#off');
  expect(requestedUrls()).toEqual(['/rows/1', '/rows/12']);
  await click(host, '#next');
  expect(requestedUrls()).toEqual(['/rows/1', '/rows/12']);
  await click(host, '#tag');
  expect(requestedUrls()).toEqual(['/rows/1', '/rows/12', '/rows/13']);
});
