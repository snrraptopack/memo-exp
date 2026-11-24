import { error } from '@memoized-dom/server';
import { and, eq } from 'drizzle-orm';
import { canEdit, type StaffMember } from '../../src/desk/analysis';
import { isSignalAvailability } from '../../src/signals/availability';
import { publications, signalAvailability } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';
import { loadAnalysis, workspaceOf } from './analyses';

export function changeSignalAvailability(id: number, availability: unknown, editor: StaffMember) {
  if (!isSignalAvailability(availability)) {
    return error({ message: 'Choose a valid signal availability.' }, { status: 400 });
  }

  return triaxisDatabase().transaction(database => {
    const analysis = loadAnalysis(id, database);
    if (!analysis) return error({ message: 'This analysis no longer exists.' }, { status: 404 });
    if (!canEdit(editor, analysis.author)) {
      return error({ message: 'Only the author or an admin can change signal availability.' }, { status: 403 });
    }
    if (!analysis.published) {
      return error({ message: 'Post the analysis before changing its availability.' }, { status: 409 });
    }
    if (analysis.published.availability === availability) return { availability };

    const publication = database.select({ id: publications.id }).from(publications).where(and(
      eq(publications.workspace, workspaceOf(id)), eq(publications.draftRevision, analysis.revision),
    )).get();
    if (!publication) return error({ message: 'This publication no longer exists.' }, { status: 404 });

    const change = { availability, updatedAt: new Date().toISOString(), updatedBy: editor.id };
    database.insert(signalAvailability).values({ publicationId: publication.id, ...change })
      .onConflictDoUpdate({ target: signalAvailability.publicationId, set: change }).run();
    return { availability };
  }, { behavior: 'immediate' });
}
