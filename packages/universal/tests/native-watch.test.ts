/**
 * The native build that stays between two saves (`src/build/native-watch.ts`): each quick build must give what
 * a build of everything gives, and notice when the app has come to use more.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { NativeBuild } from '../src/build/native-build.ts';
import { watchNative, type NativeWatch } from '../src/build/native-watch.ts';

const APP = `import { Card } from './Card.auwla';

export function App() {
  return (
    <View>
      <Card title="First card" />
    </View>
  );
}
`;
const CARD = `export function Card({ title }: { title: string }) {
  return (
    <View class="card">
      <Text>{title}</Text>
    </View>
  );
}

<style>
  .card {
    padding: 11px;
  }
</style>
`;

let root: string;
let watch: NativeWatch;
const save = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const names = ({ apis, elements }: NativeBuild) => [...apis, ...elements].map(({ name }) => name);

/** The bundle that `watch` makes after `changed` was saved, and the one that a new beginning makes of the same files. */
async function bothWays(changed: readonly string[]) {
  const quick = await watch.build(changed);
  const quickly = readFileSync(quick.bundle);
  const again = watchNative({ root, clientEntry: 'src/main.ts', quiet: true, outDir: 'dist/again' });
  const anew = await again.build();
  const fresh = readFileSync(anew.bundle);
  await again.close();
  return { build: quick, text: quickly.toString('latin1'), same: quickly.equals(fresh) };
}

beforeAll(async () => {
  // Inside this package, so that the app finds the packages it imports.
  root = mkdtempSync(join(import.meta.dir, 'fixtures', '.watch-'));
  save('src/main.ts', "import { mount } from '@auwla/runtime/client';\nimport { App } from './App.auwla';\nmount('root', App);\n");
  save('src/App.auwla', APP);
  save('src/Card.auwla', CARD);
  watch = watchNative({ root, clientEntry: 'src/main.ts', quiet: true });
  await watch.build();
}, 60_000);
afterAll(async () => {
  await watch.close();
  rmSync(root, { recursive: true, force: true });
});

it('gives what a build of everything gives, for a changed text, style and file', async () => {
  save('src/App.auwla', APP.replace('First card', 'Second card'));
  const text = await bothWays(['src/App.auwla']);
  expect([text.same, text.text.includes('Second card'), text.text.includes('First card')]).toEqual([true, true, false]);

  save('src/Card.auwla', CARD.replace('11px', '17px'));
  const style = await bothWays(['src/Card.auwla']);
  expect([style.same, style.text.includes('17px'), style.text.includes('11px')]).toEqual([true, true, false]);

  // A new file, and later none again.
  save('src/Badge.auwla', CARD.replace('Card', 'Badge').replace('{title}<', '"Badge of " {title}<'));
  expect((await bothWays(['src/Badge.auwla'])).same).toBe(true);
  save('src/App.auwla', APP.replaceAll('Card', 'Badge'));
  const file = await bothWays(['src/App.auwla']);
  expect([file.same, file.text.includes('Badge of')]).toEqual([true, true]);
  save('src/App.auwla', APP);
  rmSync(join(root, 'src/Badge.auwla'));
  const without = await bothWays(['src/App.auwla', 'src/Badge.auwla']);
  expect([without.same, without.text.includes('Badge of')]).toEqual([true, false]);
}, 120_000);

it('goes on after a mistake, with what was saved along with it', async () => {
  save('src/App.auwla', APP);
  save('src/Card.auwla', CARD);
  await watch.build(['src/App.auwla', 'src/Card.auwla']);

  save('src/Card.auwla', CARD.replace('11px', '23px'));
  save('src/App.auwla', `${APP}const = ;\n`);
  await expect(watch.build(['src/App.auwla', 'src/Card.auwla'])).rejects.toThrow('src/App.auwla:');
  save('src/App.auwla', APP);
  const fixed = await bothWays(['src/App.auwla']);
  expect([fixed.same, fixed.text.includes('23px')]).toEqual([true, true]);

  // One that only the bundler finds.
  save('src/App.auwla', APP.replace('import { Card }', "import './nothing.js';\nimport { Card }"));
  await expect(watch.build(['src/App.auwla'])).rejects.toThrow('nothing.js');
  save('src/App.auwla', APP);
  expect((await bothWays(['src/App.auwla'])).same).toBe(true);
}, 120_000);

it('follows a CSS file that a module imports, and what that one takes from another', async () => {
  save('src/theme.css', "@import './sizes.css';\n.card { margin-top: 1313px }\n");
  save('src/sizes.css', '.card { inset: 3px }\n');
  save('src/Card.auwla', `import './theme.css';\n${CARD}`);
  const added = await bothWays(['src/Card.auwla']);
  expect([added.same, added.text.includes('1313px')]).toEqual([true, true]);

  save('src/theme.css', "@import './sizes.css';\n.card { margin-top: 1919px }\n");
  const own = await bothWays(['src/theme.css']);
  expect([own.same, own.text.includes('1919px'), own.text.includes('1313px')]).toEqual([true, true, false]);

  save('src/sizes.css', '.card { inset: 1717px }\n');
  const taken = await bothWays(['src/sizes.css']);
  expect([taken.same, taken.text.includes('1717px')]).toEqual([true, true]);
}, 120_000);

it('does not begin again for a comment', async () => {
  save('src/App.auwla', APP);
  save('src/Card.auwla', CARD);
  const before = await watch.build(['src/App.auwla', 'src/Card.auwla']);
  save('src/Card.auwla', CARD.replace('  return', '  // Like navigator.share, and fetch(url).\n  return'));
  // The same answer, and not one like it: nothing was looked for again.
  expect(await watch.build(['src/Card.auwla'])).toBe(before);
}, 60_000);

it('notices each thing the app comes to use', async () => {
  save('src/App.auwla', APP);
  save('src/Card.auwla', CARD);
  expect(names(await watch.build(['src/App.auwla', 'src/Card.auwla']))).toEqual([]);

  /** What the app is found to use once its card has this inside. */
  const withInside = async (inside: string, imports = '') => {
    save('src/Card.auwla', `${imports}${CARD.replace('<Text>{title}</Text>', inside)}`);
    return names(await watch.build(['src/Card.auwla']));
  };
  expect(await withInside('<Text onClick={() => navigator.share({ title })}>"Share"</Text>')).toEqual(['share']);
  expect(await withInside('<Text onClick={() => { const { clipboard } = navigator; clipboard.writeText(title); }}>"Copy"</Text>')).toContain('clipboard');
  expect(await withInside('<Text onClick={() => new Notification(title)}>"Tell"</Text>')).toContain('notification');
  expect(await withInside('<Text onClick={() => { console.log(crypto.randomUUID()); }}>"Id"</Text>')).toContain('random');
  expect(await withInside('<svg viewBox="0 0 24 24"><path d="M0 0h4" /></svg>')).toContain('svg');
  expect(await withInside('<Video src="https://example.com/a.mp4" />')).toContain('video');
  expect(await withInside('<WebView src="https://example.com" />')).toContain('webview');
  expect(await withInside('<ScrollView onRefresh={async () => {}}><Text>"a"</Text></ScrollView>')).toContain('refresh');

  expect(await withInside('<Text onClick={() => { void pickFiles(); }}>"Pick"</Text>', "import { pickFiles } from '@auwla/universal/files';\n")).toContain('files');
  expect(await withInside('<Text onClick={() => { console.log(new Date(0).toLocaleDateString("fr-FR")); }}>"Day"</Text>')).toContain('locales');
  // The languages the app carries are there for the quick builds too.
  expect(await withInside('<Text onClick={() => { console.log(new Date(0).toLocaleDateString("fr-FR")); }}>"Today"</Text>')).toContain('locales');

  save('src/Card.auwla', CARD.replace('padding: 11px', 'backdrop-filter: blur(8px)'));
  expect(names(await watch.build(['src/Card.auwla']))).toContain('blur');

  // The network, in a watch of its own: once an app has it, it keeps it until the watch ends.
  save('src/Card.auwla', CARD);
  const another = watchNative({ root, clientEntry: 'src/main.ts', quiet: true });
  expect((await another.build()).network).toBe(false);
  save('src/Card.auwla', CARD.replace('<Text>', "<Text onClick={() => { void fetch('https://example.com'); }}>"));
  expect((await another.build(['src/Card.auwla'])).network).toBe(true);
  await another.close();
}, 180_000);

it('gives a page what its packages use of a browser, though no code of the app names it', async () => {
  save('src/App.auwla', APP);
  save('src/Card.auwla', CARD);
  // In a new watch: one keeps what it has found, such as the part for an `<svg>`, until it ends.
  await watch.close();
  watch = watchNative({ root, clientEntry: 'src/main.ts', quiet: true });
  expect((await watch.build()).browserParts).toEqual([]);

  save('node_modules/confetti/package.json', JSON.stringify({ name: 'confetti', version: '1.0.0', main: 'index.js' }));
  save('node_modules/confetti/index.js', `module.exports = function throwIt() {
  var canvas = document.createElement('canvas');
  new window.IntersectionObserver(function () {}).observe(canvas);
  document.cookie = 'thrown=1';
  return localStorage.getItem('thrown');
};
`);
  save('src/Card.auwla', `import throwIt from 'confetti';
${CARD.replace('<Text>', '<Text onClick={() => { throwIt(); }}>')}`);
  const { build, same, text } = await bothWays(['src/Card.auwla']);
  expect([...build.browserParts].sort()).toEqual([
    'elements/canvas/canvas.ts',
    'lynx/saved/document-cookie.ts',
    'lynx/saved/local-storage.ts',
    'lynx/window/observers/intersection-observer.ts',
  ]);
  expect(same).toBe(true);
  // What it calls is in the bundle, with the half that the other thread has.
  expect(text.includes('rootMargin takes pixels')).toBe(true);

  // They stay for the quick builds that follow.
  save('src/App.auwla', APP.replace('First card', 'Next card'));
  const next = await bothWays(['src/App.auwla']);
  expect([next.same, next.build.browserParts.length]).toEqual([true, 4]);
}, 120_000);
