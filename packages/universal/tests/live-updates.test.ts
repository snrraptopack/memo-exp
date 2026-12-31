/**
 * What `auwla android --watch` is made of (`src/android/live-updates.ts`): hearing of the files that are saved,
 * and giving the phone each new bundle.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { androidParts, needsNewApp } from '../src/android/android.ts';
import { keepClear } from '../src/commands/phone-app.ts';
import { isSourceFile, serveUpdates, watchProject } from '../src/android/live-updates.ts';
import { NATIVE_APIS } from '../apis/index.ts';
import { nativeSettings } from '../src/build/native-config.ts';
import { NATIVE_ELEMENTS } from '../elements/index.ts';

/** What each test leaves to be ended. */
const endings: (() => void)[] = [];
afterEach(() => {
  for (const end of endings.splice(0)) end();
});

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** When the project's page was written, in seconds. */
const WRITTEN = 1_700_000_000;

/** A project with `src/pages/Home.auwla`, followed. */
function followedProject() {
  const root = mkdtempSync(join(tmpdir(), 'auwla-watch-'));
  mkdirSync(join(root, 'src/pages'), { recursive: true });
  mkdirSync(join(root, '.auwla'));
  writeFileSync(join(root, 'src/pages/Home.auwla'), 'first');
  // Written at a whole second, which a test can say again exactly.
  utimesSync(join(root, 'src/pages/Home.auwla'), WRITTEN, WRITTEN);
  const changes = watchProject(root);
  endings.push(() => {
    changes.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, changes, save: (path: string, text: string) => writeFileSync(join(root, path), text) };
}

describe('the files that are saved', () => {
  it('knows an app\'s files from what is built and what a server writes', () => {
    for (const path of ['src/App.auwla', 'server.ts', 'src\\styles\\page.css', 'native.config.ts', 'src/logo.PNG']) {
      expect([path, isSourceFile(path)]).toEqual([path, true]);
    }
    for (const path of ['.auwla/native/page.js', 'dist/client/app.js', 'src/node_modules/a/index.js', 'data/app.sqlite', 'notes.txt', '.env.json']) {
      expect([path, isSourceFile(path)]).toEqual([path, false]);
    }
  });

  it('knows the files of a plugin\'s native code, and takes no other text for one', () => {
    for (const path of ['android/Torch.java', 'android/Torch.kt', 'android/libraries.txt', 'android\\AndroidManifest.xml', 'android/res/raw/beep.ogg', 'desktop/Torch.ts']) {
      expect([path, isSourceFile(`src/plugins/torch/${path}`)]).toEqual([path, true]);
    }
    for (const path of ['libraries.txt', 'data/feed.xml', '.auwla/android/app/src/main/AndroidManifest.xml', 'node_modules/a/android/libraries.txt']) {
      expect([path, isSourceFile(path)]).toEqual([path, false]);
    }
  });

  it('gives the files saved together, once', async () => {
    const { changes, save } = followedProject();
    save('src/pages/Home.auwla', 'second');
    save('server.ts', '');
    save('.auwla/types.ts', '');
    expect(await changes.next()).toEqual(['server.ts', 'src/pages/Home.auwla']);
  });

  it('is silent about a file that was only read', async () => {
    const { root, changes, save } = followedProject();
    // As Windows tells of a file that was read: an event, and nothing written.
    utimesSync(join(root, 'src/pages/Home.auwla'), WRITTEN + 5, WRITTEN);
    save('server.ts', '');
    expect(await changes.next()).toEqual(['server.ts']);
  });

  it('hears of a file each time an editor replaces it', async () => {
    const { root, changes, save } = followedProject();
    for (const text of ['second', 'third', 'fourth']) {
      const saved = changes.next();
      save('src/pages/Home.tmp', text);
      renameSync(join(root, 'src/pages/Home.tmp'), join(root, 'src/pages/Home.auwla'));
      expect(await saved).toEqual(['src/pages/Home.auwla']);
    }
  });

  it('hears of the files in a new folder, and of what is saved there later', async () => {
    const { root, changes, save } = followedProject();
    mkdirSync(join(root, 'src/new/deep'), { recursive: true });
    save('src/new/deep/Card.auwla', '');
    expect(await changes.next()).toEqual(['src/new/deep/Card.auwla']);

    save('src/new/deep/Card.auwla', 'changed');
    expect(await changes.next()).toEqual(['src/new/deep/Card.auwla']);
  });

  it('keeps what is saved during a build for after it', async () => {
    const { changes, save } = followedProject();
    save('server.ts', '');
    await changes.next();
    save('src/pages/Home.auwla', 'second');
    await wait(300);
    expect(await changes.next()).toEqual(['src/pages/Home.auwla']);
  });
});

describe('the bundle for the phone', () => {
  /** The updates, and the phone's two questions to them. */
  async function served(holdFor?: number) {
    const updates = await serveUpdates(holdFor);
    endings.push(() => updates.close());
    const ask = (question: string) => fetch(`http://127.0.0.1:${updates.port}/${question}`);
    return {
      updates,
      bundle: (app = 'com.ama.notes') => ask(`bundle?app=${app}`),
      next: (shown: string, app = 'com.ama.notes') => ask(`next?app=${app}&shown=${shown}`),
    };
  }

  it('answers a phone that waits as soon as there is another bundle', async () => {
    const { updates, bundle, next } = await served();
    expect(updates.publish('com.ama.notes', Buffer.from('first'))).toBe(true);
    const first = await bundle();
    expect(await first.text()).toBe('first');

    let answered = false;
    const waiting = next(first.headers.get('x-auwla-version')!).then((answer) => {
      answered = true;
      return answer.status;
    });
    await wait(50);
    // The same bundle again is no news.
    expect(updates.publish('com.ama.notes', Buffer.from('first'))).toBe(false);
    await wait(50);
    expect(answered).toBe(false);

    expect(updates.publish('com.ama.notes', Buffer.from('second'))).toBe(true);
    expect(await waiting).toBe(200);
    expect(await (await bundle()).text()).toBe('second');
  });

  it('answers a phone that missed one at once, and tells one that waited long to ask again', async () => {
    const { updates, bundle, next } = await served(50);
    updates.publish('com.ama.notes', Buffer.from('first'));
    expect((await next('')).status).toBe(200);
    expect((await next((await bundle()).headers.get('x-auwla-version')!)).status).toBe(204);
  });

  it('hands on what the app reports of itself', async () => {
    const reports: string[] = [];
    const updates = await serveUpdates(undefined, (text) => reports.push(text));
    endings.push(() => updates.close());
    updates.publish('com.ama.notes', Buffer.from('first'));
    const report = (app: string) => (
      fetch(`http://127.0.0.1:${updates.port}/report?app=${app}`, { method: 'POST', body: 'It took 2 s.' })
    );
    expect((await report('com.ama.notes')).status).toBe(204);
    expect((await report('com.ama.cafe')).status).toBe(404);
    expect(reports).toEqual(['It took 2 s.']);
  });

  it('gives nothing to another app on the phone', async () => {
    const { updates, bundle, next } = await served();
    expect((await bundle()).status).toBe(404);
    updates.publish('com.ama.notes', Buffer.from('first'));
    expect((await bundle('com.ama.cafe')).status).toBe(404);
    expect((await next('', 'com.ama.cafe')).status).toBe(404);
  });
});

it('builds the Android app again only for what its bundle cannot bring', () => {
  const settings = nativeSettings(tmpdir(), { name: 'Notes' }, undefined);
  const [first, second] = NATIVE_APIS;
  const element = NATIVE_ELEMENTS[0]!;
  const installed = androidParts(settings, { apis: [first!], elements: [element] });

  expect(needsNewApp(installed, androidParts(settings, { apis: [first!], elements: [element] }))).toBe(false);
  // What the app stopped using may stay.
  expect(needsNewApp(installed, androidParts(settings, { apis: [], elements: [] }))).toBe(false);
  expect(needsNewApp(installed, androidParts(settings, { apis: [first!, second!], elements: [element] }))).toBe(true);
  expect(needsNewApp(installed, androidParts({ ...settings, name: 'My Notes' }, { apis: [first!], elements: [element] }))).toBe(true);
});

it('keeps a page below the clock that asks for the whole screen and leaves no room there', () => {
  const settings = nativeSettings(tmpdir(), { name: 'Notes', edgeToEdge: true }, undefined);
  expect(keepClear(settings, { leavesRoom: false }).edgeToEdge).toBe(false);
  expect(keepClear(settings, { leavesRoom: true })).toBe(settings);

  // Leaving room later takes a new build of the app, as the choice is in it and not in its bundle.
  const parts = (leavesRoom: boolean) => androidParts(keepClear(settings, { leavesRoom }), { apis: [], elements: [] });
  expect(needsNewApp(parts(false), parts(true))).toBe(true);

  // An app that did not ask for it has nothing to be told.
  const plain = nativeSettings(tmpdir(), { name: 'Notes' }, undefined);
  expect(keepClear(plain, { leavesRoom: false })).toBe(plain);
});
