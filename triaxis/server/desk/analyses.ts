// Analyses: every analyst's trade ideas, from first draft to posted signal. The checks run here
// on every save and again inside the posting transaction, so what the browser shows is never the
// authority. Posting writes a published_signals row whose UNIQUE (workspace, draft_revision)
// key makes a repeated Post return the first signal instead of making a second one.
// Refusals are `error()` responses, so a caller's `$forms` shows their message.
import { error, type ErrorResponse } from '@memoized-dom/server';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  canEdit,
  draftStatusOf,
  statusOf,
  type AnalysisDetail,
  type DraftSummary,
  type PublishedAnalysisSummary,
  type StaffMember,
} from '../../src/desk/analysis';
import { inspectSignal, isOptionalRiskPercentage, readSignalFields } from '../../src/desk/draft/model/signal-checks';
import { emptyFields } from '../../src/desk/draft/model/signal-fields';
import type { SignalReview } from '../../src/desk/draft/model/signal-review';
import { signalCardFromDraft } from '../../src/signals/signal-card';
import { isStaffRole } from '../auth/auth';
import { analyses, publications, signalAvailability, users } from '../database/schema';
import { triaxisDatabase, type TriaxisQueries } from '../database/sqlite';
import { publicationFromRow } from './publications';

export function workspaceOf(id: number) {
  return `analysis:${id}`;
}

function selectAnalyses(database: TriaxisQueries) {
  return database.select({ analysis: analyses, author: users, publication: publications, availability: signalAvailability })
    .from(analyses)
    .leftJoin(users, eq(users.id, analyses.authorId))
    .leftJoin(publications, eq(publications.workspace, sql`'analysis:' || ${analyses.id}`))
    .leftJoin(signalAvailability, eq(signalAvailability.publicationId, publications.id));
}

type AnalysisRow = NonNullable<ReturnType<ReturnType<typeof selectAnalyses>['get']>>;

function authorOf(row: AnalysisRow): StaffMember {
  const author = row.author;
  return {
    id: row.analysis.authorId,
    name: author?.name || author?.email || 'Former staff member',
    role: isStaffRole(author?.role) ? author.role : 'analyst',
  };
}

function reviewOf(row: typeof analyses.$inferSelect) {
  const fields = readSignalFields(row.fields);
  if (!fields) throw new Error(`Analysis ${row.id} has invalid stored fields`);
  return { fields, review: inspectSignal(fields) };
}

/** What a rejected or incomplete analysis still needs, as one line for the list. */
function attentionOf(review: SignalReview): string {
  const failed = review.checks.find(check => check.status === 'fail');
  if (failed) return failed.detail;
  if (review.missing.length > 0) return `Missing ${review.missing.join(', ').toLowerCase()}.`;
  const pending = review.checks.find(check => check.status === 'pending');
  if (pending) return pending.detail;
  const warning = review.checks.find(check => check.status === 'warning');
  return warning ? warning.detail : 'Price checks complete.';
}

export function listPublishedAnalyses(): PublishedAnalysisSummary[] {
  const rows = selectAnalyses(triaxisDatabase()).where(isNotNull(publications.id))
    .orderBy(desc(publications.publishedAt), desc(publications.id)).all();
  return rows.map(row => {
    const published = publicationFromRow(row.publication!, row.availability?.availability ?? null);
    return {
      id: row.analysis.id,
      author: authorOf(row),
      axis: published.card.axis,
      symbol: published.card.symbol,
      direction: published.card.direction,
      signalId: published.id,
      availability: published.availability,
      publishedAt: published.publishedAt,
    };
  });
}

export function listAnalysisDrafts(authorId: string): DraftSummary[] {
  const rows = selectAnalyses(triaxisDatabase()).where(and(eq(analyses.authorId, authorId), isNull(publications.id)))
    .orderBy(desc(analyses.updatedAt), desc(analyses.id)).all();
  return rows.map(row => {
    const { fields, review } = reviewOf(row.analysis);
    return {
      id: row.analysis.id,
      title: fields.title,
      axis: fields.axis,
      symbol: fields.symbol,
      status: draftStatusOf(review),
      attention: attentionOf(review),
      updatedAt: row.analysis.updatedAt,
    };
  });
}

/** Everyone who has written an analysis, plus the viewer, for the list's analyst filter. */
export function listAuthors(viewer: StaffMember): StaffMember[] {
  const rows = triaxisDatabase().select().from(users)
    .where(inArray(users.role, ['admin', 'analyst'])).orderBy(users.name).all();
  const staff = rows.map(row => ({
    id: row.id,
    name: row.name || row.email,
    role: isStaffRole(row.role) ? row.role : 'analyst' as const,
  }));
  return staff.some(member => member.id === viewer.id) ? staff : [viewer, ...staff];
}

export function loadAnalysis(id: number, database: TriaxisQueries = triaxisDatabase()): AnalysisDetail | null {
  if (!Number.isSafeInteger(id) || id < 1) return null;

  const row = selectAnalyses(database).where(eq(analyses.id, id)).get();

  if (!row) return null;

  const { fields, review } = reviewOf(row.analysis);
  const originalNote = row.publication?.draftRevision === row.analysis.revision ? fields.note : undefined;
  const published = row.publication
    ? publicationFromRow(row.publication, row.availability?.availability ?? null, originalNote)
    : null;

  return {
    id: row.analysis.id,
    author: authorOf(row),
    fields,
    revision: row.analysis.revision,
    review,
    status: statusOf(review, published !== null),
    published,
    createdAt: row.analysis.createdAt,
    updatedAt: row.analysis.updatedAt,
  };
}

export function createAnalysis(author: StaffMember) {
  const now = new Date().toISOString();

  const fields = { ...emptyFields, targets: [...emptyFields.targets] };

  const row = triaxisDatabase().insert(analyses).values({
    authorId: author.id,
    revision: 1,
    fields,
    verdict: inspectSignal(fields).verdict,
    createdAt: now,
    updatedAt: now,
  }).returning({ id: analyses.id }).get();

  return row;
}

function missingAnalysis(): ErrorResponse {
  return error({ message: 'This analysis no longer exists.' }, { status: 404 });
}

/** The failure that stops `editor` changing analysis `detail`, or null when they can. */
function editBlock(detail: AnalysisDetail, editor: StaffMember): ErrorResponse | null {
  if (!canEdit(editor, detail.author))
    return error({ message: `Only ${detail.author.name} or an admin can change this analysis.` }, { status: 403 });
  if (detail.published)
    return error({ message: `This analysis was posted as ${detail.published.id} and can no longer change.` }, { status: 409 });

  return null;
}

export function deleteAnalysisDraft(id: number, revision: number, editor: StaffMember) {
  return triaxisDatabase().transaction(database => {
    const detail = loadAnalysis(id, database);
    if (!detail) return missingAnalysis();

    const blocked = editBlock(detail, editor);
    if (blocked) return blocked;
    if (detail.revision !== revision) {
      return error({ message: 'This draft changed since you opened it. Reload before deleting it.' }, { status: 409 });
    }

    database.delete(analyses).where(eq(analyses.id, id)).run();
    return { id };
  }, { behavior: 'immediate' });
}

export function saveAnalysis(id: number, revision: number, input: unknown, editor: StaffMember) {
  const fields = readSignalFields(input);

  if (!fields || !Number.isSafeInteger(revision) || revision < 1) {
    return error(
      { message: 'The analysis has invalid fields. Check the selected market and values.' },
      { status: 400 },
    );
  }

  if (!isOptionalRiskPercentage(fields.risk)) {
    return error(
      { message: 'Enter risk as a non-negative number or leave it blank.' },
      { status: 400 },
    );
  }

  return triaxisDatabase().transaction(database => {
    const detail = loadAnalysis(id, database);
    if (!detail) return missingAnalysis();

    const blocked = editBlock(detail, editor);
    if (blocked) return blocked;

    const review = inspectSignal(fields);
    // The revision is checked in the same statement, so a stale tab cannot overwrite newer work.
    const result = database.update(analyses).set({
      revision: revision + 1,
      fields,
      verdict: review.verdict,
      updatedAt: new Date().toISOString(),
    }).where(and(eq(analyses.id, id), eq(analyses.revision, revision)))
      .returning({ id: analyses.id }).all();

    if (result.length !== 1) {
      return error(
        { message: 'Someone saved a newer version of this analysis. Copy any unsaved changes, then reload.' },
        { status: 409 },
      );
    }

    return loadAnalysis(id, database)!;
  }, { behavior: 'immediate' });
}

function postBlock(review: SignalReview): string {
  const failed = review.checks.find(check => check.status === 'fail');
  if (failed) return `Rejected: ${failed.detail}`;
  if (review.missing.length > 0) return `Complete these fields before posting: ${review.missing.join(', ')}.`;
  return review.checks.find(check => check.status === 'pending')?.detail ?? 'Complete the checks before posting.';
}

export function publishAnalysis(id: number, revision: number, publisher: StaffMember) {
  // The checks, the revision and the write share one write lock.
  return triaxisDatabase().transaction(database => {
    const detail = loadAnalysis(id, database);

    if (!detail) return missingAnalysis();

    if (!canEdit(publisher, detail.author)) {
      return error({ message: `Only ${detail.author.name} or an admin can post this analysis.` }, { status: 403 });
    }

    // A retry by an authorized publisher returns the first signal.
    if (detail.published) return detail;

    if (detail.revision !== revision) {
      return error(
        { message: 'The analysis changed since you opened it. Reload to post the latest version.' },
        { status: 409 },
      );
    }

    if (detail.review.verdict !== 'Ready to post') {
      return error({ message: postBlock(detail.review) }, { status: 422 });
    }

    const card = signalCardFromDraft(detail.fields);
    database.insert(publications).values({
      workspace: workspaceOf(id),
      draftRevision: revision,
      snapshot: card,
      publishedAt: new Date().toISOString(),
      publishedBy: publisher.id,
    }).onConflictDoNothing({ target: [publications.workspace, publications.draftRevision] }).run();

    return loadAnalysis(id, database)!;
  }, { behavior: 'immediate' });
}
