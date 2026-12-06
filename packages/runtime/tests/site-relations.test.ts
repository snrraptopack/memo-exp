import { expect, it } from 'bun:test';
import { siteRelations } from '../src/site-relations';
import type { SiteNote } from '../src/site-notes';

function note(fields: Partial<SiteNote>): SiteNote {
  return { node: {} as Node, kind: 'text', name: '', code: '', reads: [], writes: [], calls: [], ...fields };
}

it('skips page traversal when the selection has no recorded reads', () => {
  const selected = [note({ kind: 'event', name: 'click' }), note({ code: 'Static' })];
  const result = siteRelations(selected, () => {
    throw new Error('The page should not be read for this selection');
  });

  expect(result).toEqual({ listeners: [], sources: [] });
});

it('uses one scan for writers of derived state and callers related to a live source', () => {
  const selected = [note({ reads: [{ name: 'summary.title', kind: 'derived', from: ['count', 'notes'] }] })];
  const increment = note({ kind: 'event', name: 'click', writes: ['count', 'unrelated'] });
  const submit = note({ kind: 'event', name: 'submit', calls: ['addNote'] });
  const other = note({ kind: 'event', name: 'click', writes: ['unrelated'] });
  let scans = 0;

  const result = siteRelations(selected, () => {
    scans++;
    return [
      ...selected,
      note({ reads: [{ name: 'notes', kind: 'source', from: ['getNotes'] }] }),
      increment,
      submit,
      other,
    ];
  });

  expect(scans).toBe(1);
  expect(result.sources).toEqual(['getNotes']);
  expect(result.listeners).toEqual([{ note: increment, writes: ['count'] }, { note: submit, writes: [] }]);
});
