import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Axis } from '../../src/desk/draft/model/signal-fields';
import type { SignalAvailability } from '../../src/signals/availability';
import type { PublishedSignal } from '../../src/signals/signal-card';
import { analyses, publications, signalAvailability } from '../database/schema';
import { triaxisDatabase } from '#server/database/sqlite';

export function publicationFromRow(
  row: typeof publications.$inferSelect,
  availability: SignalAvailability | null,
  originalNote?: unknown,
): PublishedSignal {
  const { axis, market, symbol, direction, entryType, entry, stop, targets } = row.snapshot;
  const note = row.snapshot.note ?? (typeof originalNote === 'string' ? originalNote.trim() : undefined);
  return {
    id: `TRX-${String(row.id).padStart(4, '0')}`,
    card: { axis, market, symbol, direction, entryType, entry, stop, targets, note },
    publishedAt: row.publishedAt,
    availability: availability ?? 'active',
  };
}

export function listPublishedSignals(axes: Axis[]): PublishedSignal[] {
  if (axes.length === 0) return [];

  const axis = sql<string>`json_extract(${publications.snapshot}, '$.axis')`;
  const rows = triaxisDatabase().select({
    publication: publications,
    availability: signalAvailability.availability,
    originalNote: sql<unknown>`json_extract(${analyses.fields}, '$.note')`,
  })
    .from(publications).leftJoin(signalAvailability, eq(signalAvailability.publicationId, publications.id))
    // Older snapshots omitted the note. Only read it from the exact revision that was posted.
    .leftJoin(analyses, and(
      eq(analyses.id, sql<number>`cast(substr(${publications.workspace}, length('analysis:') + 1) as integer)`),
      eq(publications.workspace, sql`'analysis:' || ${analyses.id}`),
      eq(publications.draftRevision, analyses.revision),
    ))
    .where(inArray(axis, axes))
    .orderBy(desc(publications.id)).all();

  return rows.map(row => publicationFromRow(row.publication, row.availability, row.originalNote));
}
