import type { Sql } from 'postgres';
import type { Entry } from '../../src/types';

type EntryKind = 'note' | 'message';

export async function readEntries(database: Sql, room: string, kind: EntryKind): Promise<Entry[]> {
  const rows = await database<Entry[]>`
    SELECT id, text, instance
    FROM auwla_sync_entries
    WHERE room = ${room} AND kind = ${kind}
    ORDER BY id DESC
    LIMIT 30
  `;
  return Array.from(rows).reverse();
}

export async function addEntry(database: Sql, room: string, kind: EntryKind, text: string, instance: string): Promise<Entry> {
  const [entry] = await database<[Entry]>`
    INSERT INTO auwla_sync_entries (room, kind, text, instance)
    VALUES (${room}, ${kind}, ${text}, ${instance})
    RETURNING id, text, instance
  `;
  return entry;
}
