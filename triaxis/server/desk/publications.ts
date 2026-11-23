import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Axis } from '../../src/desk/draft/model/signal-fields';
import type { PublishedSignal } from '../../src/signals/signal-card';
import { publications } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';

export function publicationFromRow(row: typeof publications.$inferSelect): PublishedSignal {
  return {
    id: `TRX-${String(row.id).padStart(4, '0')}`,
    card: row.snapshot,
    publishedAt: row.publishedAt,
  };
}

/** Reviewed publications for the members' feed. Earlier snapshots stay on the desk. */
export function listPublishedSignals(axes: Axis[]): PublishedSignal[] {
  if (axes.length === 0) return [];

  const axis = sql<string>`json_extract(${publications.snapshot}, '$.axis')`;
  const verdict = sql<string>`json_extract(${publications.snapshot}, '$.aiReview.review.verdict')`;
  const rows = triaxisDatabase().select().from(publications)
    .where(and(inArray(axis, axes), eq(verdict, 'Ready to post')))
    .orderBy(desc(publications.id)).all();

  return rows.map(publicationFromRow);
}
