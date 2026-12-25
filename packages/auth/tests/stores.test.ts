/**
 * What every store that comes with the package does. Postgres is tested where there is one:
 * `AUTH_TEST_POSTGRES=postgres://… bun test tests/stores.test.ts`.
 */
import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, it } from 'bun:test';
import { createDefine, serve } from '@auwla/server';
import { authSchema, createAuth, memoryStore, postgresStore, sqliteStore, type AuthStore, type AuthUser, type SqlAuthStore } from '../src/index';

interface Member extends AuthUser { readonly role: string }

const roles = { userColumns: { role: "TEXT NOT NULL DEFAULT 'member'" } };
const url = process.env.AUTH_TEST_POSTGRES;
const sql = url === undefined ? undefined : new Bun.SQL(url, { max: 8 });
const prefix = `t${Date.now().toString(36)}_`;

const stores: [name: string, make: () => Promise<Required<AuthStore>>][] = [
  ['memoryStore', async () => memoryStore() as Required<AuthStore>],
  ['sqliteStore', async () => {
    const store = sqliteStore(new Database(':memory:'), roles);
    await store.migrate();
    return store as unknown as Required<AuthStore>;
  }],
];
if (sql !== undefined) {
  stores.push(['postgresStore', async () => {
    const store = postgresStore(sql, { prefix, ...roles });
    await store.migrate();
    return store as unknown as Required<AuthStore>;
  }]);
}

afterAll(async () => {
  for (const table of ['sessions', 'oauth_accounts', 'tokens', 'users']) {
    for (const start of [prefix, `${prefix}odd_`]) await sql?.unsafe(`DROP TABLE IF EXISTS ${start}${table}`);
  }
  await sql?.end();
});

const person = (id: string) => ({
  id, email: `${id}@Example.com`, name: null, emailVerified: false, createdAt: '2026-12-25T07:00:00.000Z', passwordHash: 'hash',
});
const soon = () => Date.now() + 60_000;

describe.each(stores)('%s', (_name, make) => {
  it('keeps an account, by id and by email', async () => {
    const store = await make();
    await store.createUser(person('ada'));
    const byEmail = await store.getUserByEmail('ADA@example.com');
    expect(byEmail).toMatchObject({
      user: { id: 'ada', email: 'ada@example.com', name: null, emailVerified: false, createdAt: '2026-12-25T07:00:00.000Z' },
      passwordHash: 'hash',
      sessionVersion: 0,
    });
    expect(await store.getUserById('ada')).toEqual(byEmail);
    expect(await store.getUserById('nobody')).toBeNull();
    // One account for an email.
    await expect(store.createUser({ ...person('ada2'), email: 'ada@example.com' })).rejects.toThrow();
  });

  it('claims an unverified account once', async () => {
    const store = await make();
    await store.createUser(person('bob'));
    const claim = () => store.updateUser('bob', { emailVerified: true, passwordHash: null, onlyIfUnverified: true });
    const claimed = (await Promise.all([claim(), claim(), claim()])).filter((user) => user !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({ user: { emailVerified: true }, passwordHash: null, sessionVersion: 1 });
    expect((await store.updateUser('bob', {}))?.user.id).toBe('bob');
  });

  it('gives a session only to the password that was checked', async () => {
    const store = await make();
    await store.createUser(person('cy'));
    const session = (id: string, sessionVersion?: number) => ({ id: `cy-${id}`, userId: 'cy', expiresAt: soon(), ...(sessionVersion === undefined ? {} : { sessionVersion }) });
    expect(await store.createSession(session('first', 0))).toBe(true);
    await store.updateUser('cy', { passwordHash: 'new hash' });
    expect(await store.createSession(session('stale', 0))).toBe(false);
    expect(await store.getSession('cy-stale')).toBeNull();
    expect(await store.createSession(session('second', 1))).toBe(true);
    expect(await store.createSession(session('unchecked'))).toBe(true);
    expect(await store.getSession('cy-second')).toMatchObject({ id: 'cy-second', userId: 'cy', sessionVersion: 1 });
    expect(typeof (await store.getSession('cy-second'))!.expiresAt).toBe('number');

    await store.deleteUserSessions('cy', { beforeVersion: 1 });
    expect(await store.getSession('cy-first')).toBeNull();
    expect(await store.getSession('cy-second')).not.toBeNull();
    await store.deleteUserSessions('cy');
    expect(await store.getSession('cy-second')).toBeNull();
    expect((await store.getUserById('cy'))!.sessionVersion).toBe(2);
  });

  it('counts attempts, each with a number of its own when they come at once', async () => {
    const store = await make();
    const until = soon();
    const numbers = (await Promise.all(Array.from({ length: 30 }, (_, index) => store.countAttempt('fay', until + index)))).map((attempt) => attempt.count);
    expect(numbers.sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
    // The count ends when the first one said, however many follow.
    const next = await store.countAttempt('fay', until + 60_000);
    expect([next.count, next.expiresAt < until + 30]).toEqual([31, true]);
    expect((await store.countAttempt('gus', until)).count).toBe(1);

    await store.deleteTokens('attempt', 'fay');
    expect(await store.countAttempt('fay', until)).toEqual({ count: 1, expiresAt: until });
    // One that has ended starts over.
    await store.countAttempt('hal', Date.now() - 1);
    expect(await store.countAttempt('hal', until)).toEqual({ count: 1, expiresAt: until });
  });

  it('gives a token once, and clears what expired', async () => {
    const store = await make();
    await store.createUser(person('di'));
    const token = { purpose: 'reset', email: 'di@example.com', userId: 'di' } as const;
    const first = soon();
    await store.createToken({ ...token, tokenHash: 'di-1', expiresAt: first });
    await store.createToken({ ...token, tokenHash: 'di-2', expiresAt: first + 1000 });
    await store.createToken({ ...token, tokenHash: 'di-old', expiresAt: Date.now() - 1 });
    await store.createToken({ ...token, tokenHash: 'di-3', purpose: 'verify', expiresAt: first });

    const taken = (await Promise.all([1, 2, 3].map(() => store.consumeToken('reset', 'di-1')))).filter((found) => found !== null);
    expect(taken).toEqual([{ ...token, tokenHash: 'di-1', expiresAt: first }]);
    expect(await store.consumeToken('reset', 'di-old')).toBeNull();

    await store.createSession({ id: 'di-old', userId: 'di', expiresAt: Date.now() - 1 });
    await store.createSession({ id: 'di-new', userId: 'di', expiresAt: soon() });
    await store.deleteExpired();
    expect(await store.getSession('di-new')).not.toBeNull();
    await store.createToken({ ...token, tokenHash: 'di-4', expiresAt: first });
    expect(await store.consumeToken('reset', 'di-4')).not.toBeNull();
    await store.deleteTokens('reset', 'DI@example.com');
    expect(await store.consumeToken('reset', 'di-2')).toBeNull();
    expect(await store.consumeToken('verify', 'di-3')).not.toBeNull();
  });

  it('links an account at a provider, and links it again', async () => {
    const store = await make();
    await store.createUser(person('ed'));
    const account = { provider: 'github', providerUserId: 'ed-1', userId: 'ed', email: 'ed@example.com' };
    await store.linkOAuthAccount(account);
    await store.linkOAuthAccount({ ...account, email: null });
    expect(await store.getOAuthAccount('github', 'ed-1')).toEqual({ ...account, email: null });
    expect(await store.getOAuthAccount('google', 'ed-1')).toBeNull();
  });
});

describe('userColumns', () => {
  it('are on `session.user`, typed, and `require` can check them', async () => {
    const db = new Database(':memory:');
    const store = sqliteStore<Member>(db, roles);
    await store.migrate();
    await store.migrate();
    const define = createDefine();
    const auth = createAuth(define, { store, secret: 'a secret of more than sixteen characters' });
    const app = serve({ define });
    app.post('/up', async (ctx) => auth.signUp(ctx, await ctx.request.json() as { email: string; password: string }));
    // `state.session.user.role` is a string here: the route follows the guard.
    app.get('/role', auth.require(), ({ state }) => Response.json(state.session.user.role.toUpperCase()));
    app.get('/admin', auth.require((session) => session.user.role === 'admin'), async (ctx) =>
      Response.json((await auth.session(ctx))?.user.role));

    const signedUp = await app.fetch(new Request('https://app.test/up', {
      method: 'POST', body: JSON.stringify({ email: 'ada@example.com', password: 'correct horse battery' }),
    }));
    const headers = { cookie: signedUp.headers.getSetCookie()[0]!.split(';')[0]! };
    const get = (path: string) => app.fetch(new Request(`https://app.test${path}`, { headers }));
    expect(await (await get('/role')).json()).toBe('MEMBER');
    expect((await get('/admin')).status).toBe(403);
    db.run("UPDATE auwla_auth_users SET role = 'admin'");
    expect(await (await get('/admin')).json()).toBe('admin');
  });

  it('are added to a table that was made without them', async () => {
    const db = new Database(':memory:');
    const before = sqliteStore(db);
    await before.migrate();
    await before.createUser(person('ada'));
    const after: SqlAuthStore<Member> = sqliteStore<Member>(db, roles);
    await after.migrate();
    expect((await after.getUserById('ada'))!.user.role).toBe('member');
  });

  it('may have a name SQL uses itself, and a question mark in their default', async () => {
    const odd = { userColumns: { group: "TEXT NOT NULL DEFAULT 'who?'", order: 'INTEGER NOT NULL DEFAULT 3' } };
    const made: [SqlAuthStore, SqlAuthStore][] = [];
    const db = new Database(':memory:');
    made.push([sqliteStore(db), sqliteStore(db, odd)], [sqliteStore(new Database(':memory:'), odd), sqliteStore(new Database(':memory:'), odd)]);
    if (sql !== undefined) made.push([postgresStore(sql, { prefix: `${prefix}odd_` }), postgresStore(sql, { prefix: `${prefix}odd_`, ...odd })]);
    for (const [before, store] of made) {
      await before.migrate();
      await store.migrate();
      expect((await store.createUser(person('ada'))).user).toMatchObject({ group: 'who?', order: 3 });
      expect((await store.updateUser('ada', { name: 'Ada' }))?.user).toMatchObject({ name: 'Ada', group: 'who?', order: 3 });
      expect((await store.getUserByEmail('ada@example.com'))?.user).toMatchObject({ group: 'who?', order: 3 });
    }
  });

  it('refuse a name that SQL would read otherwise', () => {
    expect(authSchema('mysql', roles)).toContain("`role` TEXT NOT NULL DEFAULT 'member'");
    for (const name of ['role; DROP TABLE users', 'teamId', '1st', 'password_hash']) {
      expect(() => authSchema('sqlite', { userColumns: { [name]: 'TEXT' } })).toThrow(TypeError);
    }
  });
});
