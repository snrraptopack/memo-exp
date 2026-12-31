/** The data a native page keeps for the next time (`lynx/saved/saved-data.ts`), over Auwla's own data layer. */
import { afterEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { createDataRuntime } from '../../../data/src/client';
import { answerText, rememberAnswer } from '../../../data/src/serialization';
import { getActiveDataRuntime, reloadData } from '../../../data/src/index';
import { disposeFetchResource } from '../../../data/src/resource';
import { reloadDataRuntimeSources } from '../../../data/src/runtime-lifetime';
import { endDataStream } from '../../../data/src/stream-restoration';
import { watchResponses } from '../../lynx/network/main-thread';
import { keepData } from '../../lynx/saved/keep-data';
import { isSignInChange, SAVED_DATA_KEY, SavedData, type KeptRuntime } from '../../lynx/saved/saved-data';

/** Waits a few times in turn, and not once for longer: on a busy computer one timer may come before those of the server. */
async function wait(times = 8): Promise<void> {
  for (let time = 0; time < times; time += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
}

/** The app's saved values, which outlive a run of it. */
function savedPlace() {
  const values = new Map<string, string>();
  return {
    values,
    read: (key: string) => values.get(key) ?? null,
    write: (key: string, text: string) => void values.set(key, text),
    remove: (key: string) => void values.delete(key),
  };
}

const opened: SavedData[] = [];
afterEach(() => opened.splice(0).forEach((data) => data.close()));

/** One run of an app, whose server gives `answers()` for each path. */
function run(place: ReturnType<typeof savedPlace>, answer: (path: string) => unknown, build = 'one', source = '1 http://app.test') {
  const asked: string[] = [];
  const runtime = createDataRuntime({
    fetch: (async (input: RequestInfo | URL) => {
      const path = new URL(input instanceof Request ? input.url : String(input), 'http://app.test').pathname;
      asked.push(path);
      await wait(1);
      const value = answer(path);
      if (value === undefined) {
        throw new TypeError('no network');
      }
      return value instanceof Response ? value : Response.json(value);
    }) as typeof fetch,
  });
  const parts = { endStream: () => endDataStream(runtime), reload: () => reloadDataRuntimeSources(runtime), textOf: answerText as KeptRuntime['textOf'], remember: rememberAnswer };
  const data = new SavedData(Object.assign(runtime, parts) as unknown as KeptRuntime, place, { source, build }, 0);
  opened.push(data);
  data.open();
  /** Open a page that needs `path`: what it shows at once, and how to leave it. */
  const page = (path: string) => {
    const source = runtime.$fetch(path);
    return {
      get data() {
        return source.data as unknown;
      },
      dispose: () => disposeFetchResource(source),
    };
  };
  return { runtime, data, asked, page };
}

it('shows the last answer at once and asks for a new one, when a page is opened again', async () => {
  let count = 1;
  const { data, page, asked } = run(savedPlace(), () => ({ count: count++ }));
  const first = page('/inbox');
  expect(first.data).toBeUndefined();
  await wait();
  expect(first.data).toEqual({ count: 1 });

  data.heard();
  data.pageLeaves();
  first.dispose();
  data.pageLeft();
  await wait();

  const again = page('/inbox');
  expect(again.data).toEqual({ count: 1 });
  await wait();
  expect(again.data).toEqual({ count: 2 });
  expect(asked).toEqual(['/inbox', '/inbox']);
});

it('goes through no answer to keep it, neither one from the server nor one that it kept before', async () => {
  const place = savedPlace();
  const first = run(place, () => ({ name: 'Ama', likes: ['tea'] }));
  first.page('/me');
  await wait();
  first.data.save();

  const second = run(place, () => undefined);
  const me = second.page('/me');
  // What a component adds to the data it is given is its own, and is made again by the same code.
  (me.data as { likes: string[] }).likes.push('rain');
  const stringify = JSON.stringify;
  const written: unknown[] = [];
  JSON.stringify = ((value: unknown, ...rest: never[]) => { written.push(value); return stringify(value, ...rest); }) as typeof JSON.stringify;
  try {
    first.data.save();
    second.data.save();
  } finally {
    JSON.stringify = stringify;
  }
  // The whole of what is saved, once for each: texts.
  expect(written).toHaveLength(2);
  expect(run(place, () => undefined).page('/me').data).toEqual({ name: 'Ama', likes: ['tea'] });
});

it('opens with what was saved, without a network too', async () => {
  const place = savedPlace();
  const first = run(place, () => ({ name: 'Ama' }));
  first.page('/me');
  await wait();
  first.data.save();

  const second = run(place, () => undefined);
  const me = second.page('/me');
  expect(me.data).toEqual({ name: 'Ama' });
  await wait();
  expect(second.asked).toEqual(['/me']);
  // Asking failed, and what is known stays.
  expect(me.data).toEqual({ name: 'Ama' });
});

it('opens with it after an update of the app too, unless that has data of another version or another server', async () => {
  const place = savedPlace();
  const first = run(place, () => ({ name: 'Ama' }));
  first.page('/me');
  await wait();
  first.data.save();

  const updated = run(place, () => undefined, 'two');
  expect(updated.page('/me').data).toEqual({ name: 'Ama' });
  await wait();
  // Without a network it is still the old answer that is saved, for the update after this one.
  updated.data.save();
  expect(run(place, () => undefined, 'three').page('/me').data).toEqual({ name: 'Ama' });

  expect(run(place, () => undefined, 'two', '2 http://app.test').page('/me').data).toBeUndefined();
  expect(run(place, () => undefined, 'two', '1 http://other.test').page('/me').data).toBeUndefined();
});

it('drops the answers of an earlier build when a page fails with one, and asks the server', async () => {
  const place = savedPlace();
  const first = run(place, () => ({ name: 'Ama' }));
  first.page('/me');
  first.page('/inbox');
  await wait();
  first.data.save();

  const updated = run(place, () => ({ names: ['Ama'] }), 'two');
  let restingEnded = 0;
  updated.data.onForget = () => { restingEnded += 1; };
  // Nothing on the page has taken an old answer, so it is not to blame.
  expect(updated.data.failed()).toBe(false);
  const me = updated.page('/me');
  expect(me.data).toEqual({ name: 'Ama' });
  expect(updated.data.failed()).toBe(true);
  expect(restingEnded).toBe(1);
  expect(place.values.size).toBe(0);
  expect(me.data).toBeUndefined();
  expect(updated.page('/inbox').data).toBeUndefined();
  await wait();
  expect(me.data).toEqual({ names: ['Ama'] });

  // What this build got itself is of its own shape: a page that fails now has another reason.
  updated.data.save();
  expect(updated.data.failed()).toBe(false);
  const again = run(place, () => undefined, 'two');
  expect(again.page('/me').data).toEqual({ names: ['Ama'] });
  expect(again.data.failed()).toBe(false);
});

it('asks for each page as it is opened, with the data runtime an app has', async () => {
  // As the app's entry joins the two (`src/build/native-build.ts`). What ends the stream has to be done as it
  // returns: later it would take every answer that still waits, and the pages that need those would never ask.
  const place = savedPlace();
  const asked: string[] = [];
  let count = 1;
  stubGlobal('__AUWLA_BUILD__', 'one');
  stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input), 'http://app.test').pathname;
    asked.push(path);
    return Response.json({ path, count });
  });
  const runtime = getActiveDataRuntime();
  const start = () => {
    const data = keepData({ runtime: () => runtime as unknown as KeptRuntime, reload: reloadData, textOf: answerText as KeptRuntime['textOf'], remember: rememberAnswer, version: 1 }, place);
    opened.push(data);
    return data;
  };
  const open = (path: string) => runtime.$fetch(path);
  try {
    const before = start();
    const pages = [open('/inbox'), open('/me')];
    await wait();
    before.save();
    pages.forEach(disposeFetchResource);
    runtime.clear();
    asked.length = 0;
    count = 2;

    start();
    for (const path of ['/inbox', '/me']) {
      const page = open(path);
      expect(page.data).toEqual({ path, count: 1 });
      // Once the page is on the screen, and only the page that was opened.
      expect(asked.splice(0)).toEqual([]);
      await new Promise((resolve) => { setTimeout(resolve, 340); });
      expect(asked.splice(0)).toEqual([path]);
      expect(page.data).toEqual({ path, count: 2 });
    }
  } finally {
    runtime.clear();
    watchResponses(null);
    unstubAllGlobals();
  }
});

it('does not give one that is on the screen to a second reader as an older one', async () => {
  let count = 1;
  const { data, page, asked } = run(savedPlace(), () => ({ count: count++ }));
  const first = page('/inbox');
  await wait();
  data.save();
  const second = page('/inbox');
  expect(second.data).toEqual({ count: 1 });
  await wait();
  expect(first.data).toEqual({ count: 1 });
  expect(asked).toEqual(['/inbox']);
});

it('keeps nothing of the person before, once someone signs in or out', async () => {
  const place = savedPlace();
  let person = 'Ama';
  const { data, page } = run(place, () => ({ person }));
  const profile = page('/profile');
  await wait();
  data.heard();
  data.pageLeaves();
  profile.dispose();
  data.pageLeft();
  const inbox = page('/inbox');
  await wait();
  data.save();
  expect(place.values.get(SAVED_DATA_KEY)).toContain('Ama');

  // Ama signs out while her inbox shows. Not even that is kept as it leaves.
  data.forget();
  expect(place.values.size).toBe(0);
  data.heard();
  data.pageLeaves();
  inbox.dispose();
  data.pageLeft();
  await wait();

  person = 'Kojo';
  for (const path of ['/profile', '/inbox']) {
    const source = page(path);
    expect(source.data).toBeUndefined();
    await wait();
    expect(source.data).toEqual({ person: 'Kojo' });
  }
  data.save();
  expect(place.values.get(SAVED_DATA_KEY)).not.toContain('Ama');
  expect(place.values.get(SAVED_DATA_KEY)).toContain('Kojo');
});

it('drops an answer the server no longer gives', async () => {
  const place = savedPlace();
  let isThere = true;
  const { data, page } = run(place, () => (isThere ? { title: 'Trip' } : Response.json({ message: 'gone' }, { status: 404 })));
  const chat = page('/chat');
  await wait();
  data.save();
  chat.dispose();
  data.pageLeft();
  await wait();
  isThere = false;
  expect(page('/chat').data).toEqual({ title: 'Trip' });
  await wait();
  data.wasRefused();
  data.save();
  expect(place.values.get(SAVED_DATA_KEY)).not.toContain('Trip');
});

it('knows signing in and out by the cookies', () => {
  const head = (...cookies: string[]) => ({
    id: 1, kind: 'head' as const, status: 200, statusText: '', url: '', redirected: false,
    headers: cookies.map((cookie) => ['set-cookie', cookie] as const),
  });
  const [get, post] = [{ method: 'GET' }, { method: 'POST' }];
  expect(isSignInChange(post, head())).toBe(false);
  expect(isSignInChange(post, head('session=a; Path=/; Max-Age=86400'))).toBe(true);
  // The same again, to have it last longer.
  expect(isSignInChange(post, head('session=a; Path=/; Max-Age=86400'))).toBe(false);
  expect(isSignInChange(get, head('session=b; Path=/'))).toBe(false);
  expect(isSignInChange(get, head('session=; Path=/; Max-Age=0'))).toBe(true);
  expect(isSignInChange(get, head('session=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT'))).toBe(true);
  expect(isSignInChange(post, { id: 1, kind: 'end' })).toBe(false);
});

it('coalesces rapid tab switches without re-stringifying unchanged sources', async () => {
  const place = savedPlace();
  const { data, page } = run(place, () => ({ items: ['a', 'b'] }));
  const inbox = page('/inbox');
  await wait();
  // Seed kept cache once via save().
  data.save();

  // Spy on JSON.stringify during rapid pageLeaves/pageLeft with no new network activity.
  const realStringify = JSON.stringify;
  let stringifies = 0;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    stringifies += 1;
    return realStringify(...args);
  }) as typeof JSON.stringify;
  try {
    data.pageLeaves();
    data.pageLeft();
    data.pageLeaves();
    data.pageLeft();
    await wait();
    expect(stringifies).toBe(0);
  } finally {
    JSON.stringify = realStringify;
  }
  inbox.dispose();
});
