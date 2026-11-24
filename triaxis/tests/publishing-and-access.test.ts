import { afterAll, beforeAll, expect, test } from 'bun:test';
import { getMigrations } from 'better-auth/db/migration';
import { eq } from 'drizzle-orm';
import { getAuth } from '../server/auth/auth';
import { analyses, publications, users } from '../server/database/schema';
import { triaxisDatabase } from '../server/database/sqlite';
import { createAnalysis, deleteAnalysisDraft, listAnalysisDrafts, listPublishedAnalyses, loadAnalysis, publishAnalysis, saveAnalysis } from '../server/desk/analyses';
import { changeSignalAvailability } from '../server/desk/availability';
import { accessFor, signalsFor } from '../server/members/access';
import { readFeed } from '../server/members/feed';
import { submitPayment } from '../server/payments/claims';
import { decidePayment } from '../server/payments/review';
import { subscriptionExpiries } from '../server/members/subscriptions';
import type { StaffMember } from '../src/desk/analysis';
import { emptyFields } from '../src/desk/draft/model/signal-fields';

const admin: StaffMember = { id: 'admin', name: 'Admin', role: 'admin' };
const analyst: StaffMember = { id: 'analyst', name: 'Analyst', role: 'analyst' };
const member = { id: 'member', name: 'Member', email: 'member@example.test', staffRole: null };

const pricedDraft = {
  ...emptyFields,
  symbol: 'EURUSD',
  direction: 'buy',
  entryType: 'market',
  entry: '1.2',
  stop: '1.19',
  targets: ['1.22'],
};

const testEnvironment = {
  TRIAXIS_DESK_DB: process.env.TRIAXIS_DESK_DB,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
};

beforeAll(async () => {
  process.env.TRIAXIS_DESK_DB = ':memory:';
  process.env.BETTER_AUTH_SECRET = 'triaxis-test-secret-only-123456789-abcd';
  process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3070';
  const migration = await getMigrations(getAuth().options);
  await migration.runMigrations();
});

afterAll(() => {
  for (const [name, value] of Object.entries(testEnvironment)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

test('publishing requires valid price levels and returns the same signal on retry', () => {
  const { id } = createAnalysis(analyst);

  saveAnalysis(id, 1, { ...pricedDraft, entryType: '' }, analyst);
  expect(loadAnalysis(id)?.status).toBe('incomplete');
  expect(publishAnalysis(id, 2, analyst)).toHaveProperty('status', 422);

  saveAnalysis(id, 2, { ...pricedDraft, targets: ['1.21'] }, analyst);
  expect(loadAnalysis(id)?.status).toBe('rejected');
  expect(publishAnalysis(id, 3, analyst)).toHaveProperty('status', 422);

  saveAnalysis(id, 3, { ...pricedDraft, stop: '1.21' }, analyst);
  expect(loadAnalysis(id)?.status).toBe('rejected');
  expect(publishAnalysis(id, 4, analyst)).toHaveProperty('status', 422);

  saveAnalysis(id, 4, pricedDraft, analyst);
  expect(loadAnalysis(id)?.status).toBe('ready');
  expect(publishAnalysis(id, 4, analyst)).toHaveProperty('status', 409);
  const posted = publishAnalysis(id, 5, analyst);
  expect(posted).toHaveProperty('published.card.entry', pricedDraft.entry);
  expect(publishAnalysis(id, 5, analyst)).toEqual(posted);
  expect(publishAnalysis(id, 5, { ...analyst, id: 'other' })).toHaveProperty('status', 403);
});

test('saved numbered targets can be read and published', () => {
  const { id } = triaxisDatabase().insert(analyses).values({
    authorId: analyst.id,
    revision: 1,
    fields: {
      axis: 'forex', symbol: 'EURUSD', direction: 'buy', entryType: 'market',
      entry: '1.2', stop: '1.19', tp1: '1.22', tp2: '', tp3: '',
    },
    verdict: 'Price checks complete',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }).returning({ id: analyses.id }).get();

  const draft = loadAnalysis(id);
  expect(draft?.fields.targets).toEqual(['1.22']);
  expect(draft?.status).toBe('ready');
  expect(publishAnalysis(id, 1, analyst)).toHaveProperty('status', 'posted');
});

test('one reference can grant access once and renewals extend only the purchased axis', () => {
  const first = submitPayment(member.id, 'single-1m', 'forex', 'bank', 'BANK-123');
  if (!('id' in first)) throw new Error('Expected a pending payment');
  expect(submitPayment(member.id, 'single-1m', 'forex', 'bank', ' BANK-123 ')).toHaveProperty('status', 409);
  const other = submitPayment('other', 'single-1m', 'forex', 'bank', 'BANK-123');
  if (!('id' in other)) throw new Error('Expected a pending payment');

  expect(decidePayment(first.id, 'approved', analyst)).toHaveProperty('status', 403);
  expect(decidePayment(first.id, 'approved', admin)).toHaveProperty('status', 'approved');
  expect(decidePayment(first.id, 'approved', admin)).toHaveProperty('status', 409);
  expect(decidePayment(other.id, 'approved', admin)).toHaveProperty('status', 409);
  expect(decidePayment(other.id, 'rejected', admin)).toHaveProperty('status', 'rejected');
  expect(subscriptionExpiries('other').size).toBe(0);

  const expiry = subscriptionExpiries(member.id).get('forex');
  expect(expiry).toBeString();
  const renewal = submitPayment(member.id, 'single-1m', 'forex', 'bank', 'BANK-124');
  if (!('id' in renewal)) throw new Error('Expected a pending renewal');
  expect(decidePayment(renewal.id, 'approved', admin)).toHaveProperty('status', 'approved');
  expect(subscriptionExpiries(member.id).get('forex')! > expiry!).toBe(true);
  expect(subscriptionExpiries(member.id, '2100-01-01T00:00:00.000Z').size).toBe(0);
  expect(accessFor({ member, role: 'user' }).filter(axis => axis.active).map(axis => axis.axis)).toEqual(['forex']);
});

test('the feed shows published signals only for the member’s axes', () => {
  const reader = { ...member, id: 'reader' };
  const payment = submitPayment(reader.id, 'single-1m', 'forex', 'bank', 'BANK-FEED');
  if (!('id' in payment)) throw new Error('Expected a pending payment');
  expect(decidePayment(payment.id, 'approved', admin)).toHaveProperty('status', 'approved');

  const { id } = createAnalysis(analyst);
  saveAnalysis(id, 1, pricedDraft, analyst);
  const visible = publishAnalysis(id, 2, analyst);
  if (!('published' in visible) || !visible.published) throw new Error('Expected a published signal');

  const crypto = createAnalysis(analyst);
  saveAnalysis(crypto.id, 1, { ...pricedDraft, axis: 'crypto', symbol: 'BTCUSDT' }, analyst);
  expect(publishAnalysis(crypto.id, 2, analyst)).toHaveProperty('status', 'posted');

  const access = accessFor({ member: reader, role: 'user' });
  expect(signalsFor(access)).toContainEqual(visible.published);
  expect(signalsFor(access).every(signal => signal.card.axis === 'forex')).toBe(true);
  expect(signalsFor(accessFor({ member: { ...member, id: 'visitor' }, role: 'user' }))).toEqual([]);
});

test('verified analysts can see published signals on all axes without a subscription', async () => {
  const auth = getAuth();
  const origin = new URL('http://127.0.0.1:3070');
  const password = 'Staff-Feed-Test-Password';
  const { user } = await auth.api.createUser({
    body: { email: 'signals-analyst@example.test', name: 'Signals Analyst', password, role: 'analyst' },
  });
  triaxisDatabase().update(users).set({ emailVerified: true }).where(eq(users.id, user.id)).run();
  const draft = createAnalysis(analyst);
  saveAnalysis(draft.id, 1, { ...pricedDraft, axis: 'crypto', symbol: 'BTCUSDT' }, analyst);
  const posted = publishAnalysis(draft.id, 2, analyst);
  if (!('published' in posted) || !posted.published) throw new Error('Expected a published signal');
  const session = await auth.api.signInEmail({ body: { email: user.email, password }, asResponse: true });
  expect(session.ok).toBe(true);
  const cookie = session.headers.getSetCookie()[0]!.split(';')[0]!;
  const request = new Request(new URL('/signals', origin), { headers: { cookie } });
  const feed = await readFeed(request);

  expect(subscriptionExpiries(user.id).size).toBe(0);
  expect(feed?.access.filter(axis => axis.active).map(axis => axis.axis)).toEqual(['forex', 'crypto', 'synthetics']);
  expect(feed?.signals).toContainEqual(posted.published);

  triaxisDatabase().update(users).set({ emailVerified: false }).where(eq(users.id, user.id)).run();
  expect(await readFeed(request)).toBeNull();
});

test('authors can close published signals without rewriting their cards, and the feed carries their availability', () => {
  const { id } = createAnalysis(analyst);
  expect(changeSignalAvailability(id, 'expired', analyst)).toHaveProperty('status', 409);
  saveAnalysis(id, 1, pricedDraft, analyst);
  const posted = publishAnalysis(id, 2, analyst);
  if (!('published' in posted) || !posted.published) throw new Error('Expected a published signal');

  expect(posted.published.availability).toBe('active');
  expect(changeSignalAvailability(id, 'expired', { ...analyst, id: 'another' })).toHaveProperty('status', 403);
  expect(changeSignalAvailability(id, 'unknown', analyst)).toHaveProperty('status', 400);
  expect(changeSignalAvailability(id, 'unavailable', analyst)).toEqual({ availability: 'unavailable' });
  expect(changeSignalAvailability(id, 'expired', admin)).toEqual({ availability: 'expired' });

  expect(loadAnalysis(id)?.published).toEqual({ ...posted.published, availability: 'expired' });
  expect(listPublishedAnalyses().find(analysis => analysis.id === id)).toHaveProperty('availability', 'expired');
  const access = accessFor({ member: { ...member, id: admin.id }, role: 'admin' });
  expect(signalsFor(access).find(signal => signal.id === posted.published?.id)).toHaveProperty('availability', 'expired');
  expect(changeSignalAvailability(id, 'active', analyst)).toEqual({ availability: 'active' });
  expect(loadAnalysis(id)?.published).toEqual(posted.published);
});

test('drafts belong to their analyst and move to the shared board only when published', () => {
  const owner = { ...analyst, id: 'draft-owner' };
  const other = { ...analyst, id: 'different-draft-owner' };
  const incomplete = createAnalysis(owner);
  const rejected = createAnalysis(owner);
  const ready = createAnalysis(owner);
  const otherDraft = createAnalysis(other);
  saveAnalysis(rejected.id, 1, { ...pricedDraft, stop: '1.21' }, owner);
  saveAnalysis(ready.id, 1, pricedDraft, owner);

  const drafts = listAnalysisDrafts(owner.id);
  expect(drafts.find(draft => draft.id === incomplete.id)).toHaveProperty('status', 'incomplete');
  expect(drafts.find(draft => draft.id === rejected.id)).toHaveProperty('status', 'rejected');
  expect(drafts.find(draft => draft.id === ready.id)).toHaveProperty('status', 'ready');
  expect(drafts).toHaveLength(3);
  expect(listAnalysisDrafts(other.id).map(draft => draft.id)).toEqual([otherDraft.id]);
  expect(listPublishedAnalyses().some(analysis => drafts.some(draft => draft.id === analysis.id))).toBe(false);

  expect(publishAnalysis(ready.id, 2, owner)).toHaveProperty('status', 'posted');
  expect(listAnalysisDrafts(owner.id).some(draft => draft.id === ready.id)).toBe(false);
  expect(listPublishedAnalyses().find(analysis => analysis.id === ready.id)).toMatchObject({
    author: { id: owner.id }, symbol: pricedDraft.symbol, availability: 'active',
  });
});

test('draft titles persist and deletion requires the latest unpublished version', () => {
  const draft = createAnalysis(analyst);
  expect(saveAnalysis(draft.id, 1, { ...emptyFields, title: 'x'.repeat(101) }, analyst)).toHaveProperty('status', 400);
  expect(saveAnalysis(draft.id, 1, { ...emptyFields, title: '  London breakout  ' }, analyst)).toHaveProperty('fields.title', 'London breakout');
  expect(listAnalysisDrafts(analyst.id).find(row => row.id === draft.id)).toHaveProperty('title', 'London breakout');
  expect(deleteAnalysisDraft(draft.id, 2, { ...analyst, id: 'other' })).toHaveProperty('status', 403);
  expect(deleteAnalysisDraft(draft.id, 1, analyst)).toHaveProperty('status', 409);
  expect(deleteAnalysisDraft(draft.id, 2, analyst)).toEqual({ id: draft.id });
  expect(loadAnalysis(draft.id)).toBeNull();
  expect(listAnalysisDrafts(analyst.id).some(row => row.id === draft.id)).toBe(false);

  const published = createAnalysis(analyst);
  saveAnalysis(published.id, 1, pricedDraft, analyst);
  expect(publishAnalysis(published.id, 2, analyst)).toHaveProperty('status', 'posted');
  expect(deleteAnalysisDraft(published.id, 2, admin)).toHaveProperty('status', 409);
});

test('published cards keep analyst notes and older cards recover notes from their original revision', () => {
  const access = accessFor({ member: { ...member, id: admin.id }, role: 'admin' });
  const note = 'Wait for the retest.\nCancel if the setup breaks.';
  const { id } = createAnalysis(analyst);
  saveAnalysis(id, 1, { ...pricedDraft, note }, analyst);
  const posted = publishAnalysis(id, 2, analyst);
  if (!('published' in posted) || !posted.published) throw new Error('Expected a published signal');

  const signalId = posted.published.id;
  expect(posted.published.card.note).toBe(note);
  expect(signalsFor(access).find(signal => signal.id === signalId)?.card.note).toBe(note);

  const { note: _, ...legacyCard } = posted.published.card;
  triaxisDatabase().update(publications).set({ snapshot: legacyCard })
    .where(eq(publications.workspace, `analysis:${id}`)).run();
  expect(loadAnalysis(id)?.published?.card.note).toBe(note);
  expect(signalsFor(access).find(signal => signal.id === signalId)?.card.note).toBe(note);

  triaxisDatabase().update(analyses).set({ revision: 3 }).where(eq(analyses.id, id)).run();
  expect(loadAnalysis(id)?.published?.card.note).toBeUndefined();
  expect(signalsFor(access).find(signal => signal.id === signalId)?.card.note).toBeUndefined();
});
