/**
 * What people saved in the examples while a browser kept it under `auwla:` and the key: Banter's
 * identity cannot be made again, and Dusk's journal is somebody's journal.
 */
import { beforeEach, expect, it } from 'bun:test';
import { rememberMe, remembered } from '../../../examples/banter/src/device';
import { eraseJournal, journal, openJournal, writePage } from '../../../examples/dusk/src/journal';
import { openSettings, setLock, settings } from '../../../examples/dusk/src/settings';

const saved = new Map<string, string>();

beforeEach(() => {
  saved.clear();
  globalThis.localStorage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  } as Storage;
});

it('Banter still knows who uses the device, and their rooms', () => {
  const me = { id: 'p1', name: 'Ama', secret: 's' };
  saved.set('auwla:me', JSON.stringify(me));
  saved.set('auwla:rooms', '["abc"]');
  expect(remembered()).toEqual({ me, rooms: ['abc'], read: {} } as never);

  rememberMe({ ...me, name: 'Ama M.' } as never);
  expect(remembered().me!.name).toBe('Ama M.');
  expect(saved.has('auwla:me')).toBe(false);
});

it('Dusk still has the journal and the lock, and erases both copies', () => {
  const page = { day: '2026-12-20', mood: null, text: 'Rain', tags: [] };
  saved.set('auwla:pages', JSON.stringify({ [page.day]: page }));
  saved.set('auwla:lock', 'true');
  openJournal();
  openSettings();
  expect(journal.pages[page.day]!.text).toBe('Rain');
  expect(settings.lock).toBe(true);

  writePage('2026-12-21', { text: 'Sun' });
  setLock(false);
  openJournal();
  openSettings();
  expect(Object.keys(journal.pages)).toEqual(['2026-12-20', '2026-12-21']);
  expect(settings.lock).toBe(false);

  eraseJournal();
  expect([...saved.values()].join()).not.toContain('Rain');
});
