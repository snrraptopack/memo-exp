/** `limits`, and `requirePasswordToVerify`: how far a stranger gets with an account, and what its owner still can do. */
import { describe, expect, it, setSystemTime, spyOn } from 'bun:test';
import { createDefine, serve } from '@auwla/server';
import { createAuth, memoryStore, type AuthStore, type BuiltInAuthConfig } from '../src/index';

const owner = { email: 'owner@example.com', password: 'correct horse battery' };
const wrong = { ...owner, password: 'a wrong guess' };

/** A browser: it keeps its cookies. */
function browser(app: { fetch(request: Request): Promise<Response> }) {
  const cookies = new Map<string, string>();
  return {
    cookies,
    async post(path: string, value: unknown): Promise<Response> {
      const response = await app.fetch(new Request(`https://app.test${path}`, {
        method: 'POST',
        body: JSON.stringify(value),
        headers: { cookie: [...cookies].map(([name, text]) => `${name}=${text}`).join('; ') },
      }));
      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(';');
        const at = pair!.indexOf('=');
        if (/max-age=0/i.test(cookie)) cookies.delete(pair!.slice(0, at));
        else cookies.set(pair!.slice(0, at), pair!.slice(at + 1));
      }
      return response;
    },
  };
}

function application(config: Partial<BuiltInAuthConfig> = {}) {
  const mails: { kind: string; token: string }[] = [];
  const define = createDefine();
  const auth = createAuth(define, {
    store: memoryStore(),
    secret: 'a secret of more than sixteen characters',
    email: {
      sendVerification: ({ token }) => { mails.push({ kind: 'verify', token }); },
      sendPasswordReset: ({ token }) => { mails.push({ kind: 'reset', token }); },
      sendMagicLink: ({ token }) => { mails.push({ kind: 'magic', token }); },
    },
    ...config,
  });
  const app = serve({ define });
  const json = async <TBody>(request: Request) => await request.json() as TBody;
  app.post('/up', async (ctx) => auth.signUp(ctx, await json(ctx.request)));
  app.post('/in', async (ctx) => auth.signIn(ctx, await json(ctx.request)));
  app.post('/out', (ctx) => auth.signOut(ctx));
  app.post('/reset', async (ctx) => auth.requestPasswordReset(ctx, (await json<{ email: string }>(ctx.request)).email));
  app.post('/new-password', async (ctx) => auth.resetPassword(ctx, await json(ctx.request)));
  app.post('/magic', async (ctx) => auth.sendMagicLink(ctx, (await json<{ email: string }>(ctx.request)).email));
  app.post('/magic-in', async (ctx) => auth.verifyMagicLink(ctx, (await json<{ token: string }>(ctx.request)).token));
  app.post('/verify', async (ctx) => {
    const { token, password } = await json<{ token: string; password?: string }>(ctx.request);
    return auth.verifyEmail(ctx, token, password);
  });
  app.post('/resend', async (ctx) => auth.sendVerification(ctx, (await json<{ email?: string }>(ctx.request)).email));
  const settle = () => Bun.sleep(15);
  const tokenOf = async (kind: string) => {
    await settle();
    return mails.findLast((mail) => mail.kind === kind)!.token;
  };
  return { app, mails, settle, tokenOf, open: () => browser(app) };
}

const statuses = async (times: number, call: () => Promise<Response>) => {
  const found: number[] = [];
  for (let index = 0; index < times; index++) found.push((await call()).status);
  return found;
};

describe('passwords', () => {
  it('are refused after ten wrong ones, for accounts that exist and not alike', async () => {
    const { open } = application();
    await open().post('/up', owner);
    for (const email of [owner.email, 'nobody@example.com']) {
      const stranger = open();
      expect(await statuses(12, () => stranger.post('/in', { ...wrong, email }))).toEqual([...Array(10).fill(401), 429, 429]);
      const refused = await stranger.post('/in', { ...wrong, email: email.toUpperCase() });
      expect(await refused.json()).toEqual({ message: 'Too many attempts. Try again in 15 minutes.' });
      expect(Number(refused.headers.get('retry-after'))).toBeWithin(890, 901);
    }
  });

  it('are counted when they come all at once', async () => {
    const { open } = application();
    await open().post('/up', owner);
    const answers = await Promise.all(Array.from({ length: 60 }, () => open().post('/in', wrong)));
    // Ten are tried, however many come with them: not more, and not none.
    expect(answers.filter((answer) => answer.status === 401)).toHaveLength(10);
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(50);
  });

  it('still let the owner in, from a browser that used the account before', async () => {
    const { open } = application();
    const home = open();
    await home.post('/up', owner);
    await home.post('/out', {});
    const stranger = open();
    await statuses(11, () => stranger.post('/in', wrong));
    // Even with the right password, a browser nobody knows waits.
    expect((await stranger.post('/in', owner)).status).toBe(429);
    expect((await home.post('/in', owner)).status).toBe(200);
    // It has a limit of its own.
    expect(await statuses(11, () => home.post('/in', wrong))).toEqual([...Array(10).fill(401), 429]);
  });

  it('still let the owner in after another account used the same browser', async () => {
    const { open } = application();
    const home = open();
    const accounts = ['one', 'two', 'three'].map((name) => ({ ...owner, email: `${name}@example.com` }));
    for (const account of accounts) await home.post('/up', account);
    for (const account of accounts) {
      await statuses(11, () => open().post('/in', { ...wrong, email: account.email }));
      expect((await home.post('/in', account)).status).toBe(200);
    }
  });

  it('are not counted apart for a cookie that was made up, or is of another account', async () => {
    const { open } = application();
    await open().post('/up', owner);
    const other = open();
    await other.post('/up', { ...owner, email: 'other@example.com' });
    const forged = open();
    forged.cookies.set('auwla_session_device', `${btoa('device:abc:usr_1')}.${btoa('signature')}`);
    await statuses(10, () => open().post('/in', wrong));
    expect((await other.post('/in', owner)).status).toBe(429);
    expect((await forged.post('/in', owner)).status).toBe(429);
  });

  it('start over after the right one, and when the time is up', async () => {
    const { open } = application({ limits: { signIn: { max: 2, window: 60 } } });
    await open().post('/up', owner);
    const stranger = () => open().post('/in', wrong);
    await statuses(2, stranger);
    try {
      setSystemTime(new Date(Date.now() + 61_000));
      expect(await statuses(1, stranger)).toEqual([401]);
      expect((await open().post('/in', owner)).status).toBe(200);
      expect(await statuses(3, stranger)).toEqual([401, 401, 429]);
    } finally {
      setSystemTime();
    }
  });

  it('are not limited with `limits: false`', async () => {
    const { open } = application({ limits: false });
    await open().post('/up', owner);
    expect(await statuses(15, () => open().post('/in', wrong))).toEqual(Array(15).fill(401));
  });

  it('are counted by the process for a store that can\'t count, also when each request makes its own', async () => {
    const { countAttempt: _count, deleteTokens: _delete, deleteExpired: _expired, ...store } = memoryStore();
    const define = createDefine();
    const auth = createAuth(define, {
      resolve: () => ({ store: { ...store } as AuthStore, secret: 'a secret of more than sixteen characters' }),
    });
    const app = serve({ define });
    app.post('/in', async (ctx) => auth.signIn(ctx, await ctx.request.json() as typeof owner));
    expect(await statuses(11, () => browser(app).post('/in', wrong))).toEqual([...Array(10).fill(401), 429]);
  });
});

it('sends an address five emails of a kind in an hour, whether or not it has an account', async () => {
  const { open, mails, settle } = application();
  await open().post('/up', owner);
  await settle();
  mails.length = 0;
  // Signing up sent the first of the five to verify.
  for (const [path, kind, left] of [['/reset', 'reset', 5], ['/magic', 'magic', 5], ['/resend', 'verify', 4]] as const) {
    expect(await statuses(7, () => open().post(path, owner))).toEqual([...Array(left).fill(200), ...Array(7 - left).fill(429)]);
    await settle();
    expect(mails.filter((mail) => mail.kind === kind)).toHaveLength(left);
    expect(await statuses(6, () => open().post(path, { email: 'nobody@example.com' }))).toEqual([200, 200, 200, 200, 200, 429]);
  }
});

it('lets someone sign up whose address a stranger already asked emails for', async () => {
  const { open, mails, settle } = application();
  expect(await statuses(6, () => open().post('/resend', owner))).toContain(429);
  expect((await open().post('/up', owner)).status).toBe(201);
  await settle();
  expect(mails.filter((mail) => mail.kind === 'verify')).toHaveLength(1);
});

it('clears what expired also where people only sign in with a link, or with Google', async () => {
  const store = memoryStore();
  let cleared = 0;
  const { open, tokenOf } = application({ limits: false, store: { ...store, async deleteExpired() { cleared++; } } });
  await open().post('/magic', owner);
  const token = await tokenOf('magic');
  cleared = 0;
  const random = spyOn(Math, 'random').mockReturnValue(0);
  try {
    expect((await open().post('/magic-in', { token })).status).toBe(200);
    await Bun.sleep(15);
    expect(cleared).toBe(1);
  } finally {
    random.mockRestore();
  }
});

describe('requirePasswordToVerify', () => {
  const config = { requireEmailVerification: true, requirePasswordToVerify: true };

  it('keeps a stranger\'s password off an account when the owner of the email opens the link', async () => {
    const { open, tokenOf } = application(config);
    await open().post('/up', owner); // By a stranger, with the owner's email.
    const token = await tokenOf('verify');
    const mailbox = open();
    const asked = await mailbox.post('/verify', { token });
    expect([asked.status, await asked.json()]).toEqual([401, {
      message: 'Enter the password you signed up with to confirm this email.', code: 'password_required',
    }]);
    expect((await open().post('/in', owner)).status).toBe(403);
    // A reset makes the account theirs, and ends the stranger's password.
    await mailbox.post('/reset', owner);
    expect((await mailbox.post('/new-password', { token: await tokenOf('reset'), password: 'the owner\'s own' })).status).toBe(200);
    expect((await open().post('/in', owner)).status).toBe(401);
    expect((await mailbox.post('/in', { ...owner, password: 'the owner\'s own' })).status).toBe(200);
  });

  it('asks nothing in the browser that signed up', async () => {
    for (const requireEmailVerification of [true, false]) {
      const { open, tokenOf } = application({ ...config, requireEmailVerification });
      const laptop = open();
      await laptop.post('/up', owner);
      expect((await laptop.post('/verify', { token: await tokenOf('verify') })).status).toBe(200);
      expect(laptop.cookies.has('auwla_session')).toBe(true);
    }
  });

  it('takes the password in another browser, and the link survives a wrong one', async () => {
    const { open, tokenOf } = application(config);
    await open().post('/up', owner);
    const token = await tokenOf('verify');
    const phone = open();
    const refused = await phone.post('/verify', { token, password: 'not it' });
    expect([refused.status, await refused.json()]).toEqual([401, {
      message: 'That isn\'t the password this account was made with.', code: 'password_required',
    }]);
    expect((await phone.post('/verify', { token, password: owner.password })).status).toBe(200);
    expect(phone.cookies.has('auwla_session')).toBe(true);
    expect((await phone.post('/verify', { token, password: owner.password })).status).toBe(400);
  });

  it('gives no session to a password that was replaced while it was checked', async () => {
    const store = memoryStore();
    const { open, tokenOf } = application({
      ...config,
      store: {
        ...store,
        // The owner's reset finishes after the old password was checked, and before the session.
        async updateUser(id, patch) {
          if (patch.passwordHash === undefined && patch.emailVerified === true) {
            await store.updateUser(id, { passwordHash: 'the owner\'s new hash', emailVerified: true });
            await store.deleteUserSessions(id);
          }
          return store.updateUser(id, patch);
        },
      },
    });
    await open().post('/up', owner);
    const stranger = open();
    const answer = await stranger.post('/verify', { token: await tokenOf('verify'), password: owner.password });
    expect(answer.status).toBe(401);
    expect(stranger.cookies.has('auwla_session')).toBe(false);
  });

  it('counts the passwords tried there with those tried at sign-in', async () => {
    const { open, tokenOf } = application(config);
    await open().post('/up', owner);
    const token = await tokenOf('verify');
    await statuses(6, () => open().post('/in', wrong));
    expect(await statuses(5, () => open().post('/verify', { token, password: 'a guess' }))).toEqual([401, 401, 401, 401, 429]);
  });
});
