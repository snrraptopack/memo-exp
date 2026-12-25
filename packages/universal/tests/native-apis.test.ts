/** Which native APIs an app uses (`src/build/native-apis.ts`), found in its bundled code. */
import { expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NATIVE_APIS } from '../apis/index.ts';
import { NATIVE_ELEMENTS } from '../elements/index.ts';
import { namedLocales, usedNativeApis, usesNetwork } from '../src/build/native-apis.ts';

const used = (code: string, leaveOut?: readonly string[]) => usedNativeApis(code, leaveOut).map(({ name }) => name);

it.each([
  ['navigator.clipboard.writeText("x")', ['clipboard']],
  ['globalThis.navigator?.share({url})', ['share']],
  ['navigator.vibrate?.(10)', ['vibrate']],
  ['window.navigator["share"](data)', ['share']],
  ['if("canShare"in navigator)show()', ['share']],
  // `?.`, as the bundler rewrites it.
  ['null===(e=(t=navigator).vibrate)||void 0===e||e.call(t,12)', ['vibrate']],
  ['null===(e=navigator)||void 0===e?void 0:e.share({url:u})', ['share']],
  ['const{clipboard:c,share}=navigator;', ['clipboard', 'share']],
  ['navigator.geolocation.getCurrentPosition(show)', ['location']],
  ['if("granted"===Notification.permission)new Notification("Hi")', ['notification']],
  ['"undefined"!=typeof Notification', ['notification']],
  ['globalThis.Notification?.requestPermission()', ['notification']],
  ['new Intl.DateTimeFormat("en-GB")', ['locales']],
  ['total.toLocaleString()', ['locales']],
  ['day.toLocaleDateString("fr")', ['locales']],
  ['const id=crypto.randomUUID()', ['random']],
  ['Promise.reject(Error("auwla: [auwla-unlock] this device…"))', ['unlock']],
  // Calls whose reads Auwla follows.
  ['a(b(e(day),"toLocaleDateString"),[void 0,{month:"long"}],[1],!0)', ['locales']],
  ['a(b(crypto,"randomUUID"),[],[],!0)', ['random']],
  ['a(b(Intl,"DateTimeFormat"),[],[],!0)', ['locales']],
  ['a(b(navigator,"canShare"),[t],[],!0)', ['share']],
  ['a(Notification,[title],[0])', ['notification']],
  // `<a download="a.txt">`, `<a download={name}>` and `link.download = name`.
  ['[["a",["href","/a.txt","download","a.txt"],"Save"]]', ['download']],
  ['setAttributeValue(a, "download", name)', ['download']],
  ['link.download="drawing.png";link.click()', ['download']],
  ['throw Error("auwla: [auwla-files] files can be picked only…")', ['files']],
  // What a `<canvas>` draws, and pictures in code.
  ['pen.drawImage(photo,0,0)', ['pictures']],
  ['a(b(pen,"createPattern"),[photo,"repeat"],[0],!0)', ['pictures']],
  ['const photo=new Image;photo.src=url', ['pictures']],
  ['new globalThis.Image(10,10)', ['pictures']],
  ['globalThis.__auwlaDocument.createElement("img")', ['pictures']],
  ['a(b(globalThis.__auwlaDocument,"createElement"),["img"],[],!0)', ['pictures']],
  ['await createImageBitmap(file)', ['pictures']],
  ['pen.fillText("Hi",0,0);pen.measureText("Hi")', ['letters']],
])('finds what %s uses', (code, expected) => {
  expect(used(code)).toEqual(expected);
});

it.each([
  // The same words, about something else.
  'post.share(); const share = 1; el.className = "share clipboard"',
  'navigator.sharepoint(); navigator.onLine; myNavigator.share()',
  'const { share } = post; use(navigator)',
  '(t=navigator).onLine;t=post;t.share()',
  'if(file.download===done)download(file);const text="download"',
  'class Notification{}new Notification(1);app.Notification.x;new NotificationList',
  'new ImageData(1,1);createElement("canvas");pen.fillRect(0,0,1,1);const names=["img"]',
])('finds nothing in %s', (code) => {
  expect(used(code)).toEqual([]);
});

it('leaves out what the app says it does not want', () => {
  expect(used('navigator.share(); navigator.vibrate(1)', ['vibrate'])).toEqual(['share']);
});

it('has the page side and the Java of each', () => {
  for (const { name, install, javaClass } of NATIVE_APIS) {
    const folder = join(import.meta.dir, '../apis', name);
    expect(readFileSync(join(folder, 'page.ts'), 'utf8')).toContain(`export function ${install}(`);
    // Some only a desktop has to be asked for, and that one has them then.
    const file = javaClass === undefined ? 'desktop.js' : join('android', `${javaClass}.java`);
    expect([name, existsSync(join(folder, file))]).toEqual([name, true]);
  }
});

it('leaves no folder of an API or an element out of the lists', () => {
  const foldersWith = (kind: string, file: string) => readdirSync(join(import.meta.dir, '..', kind))
    .filter((name) => existsSync(join(import.meta.dir, '..', kind, name, file)))
    .sort();

  expect(NATIVE_APIS.map(({ name }) => name).sort()).toEqual(foldersWith('apis', 'about.ts'));
  expect(NATIVE_ELEMENTS.map(({ name }) => name).sort()).toEqual(foldersWith('elements', 'about.ts'));

  // The desktop's is plain JavaScript that only Lynxtron can load.
  const host = readFileSync(join(import.meta.dir, '../desktop/host-calls.js'), 'utf8');
  const onDesktop = [...host.matchAll(/from '\.\.\/apis\/(\w+)\/desktop\.js'/g)].map(([, name]) => name!);
  expect(onDesktop.sort()).toEqual(foldersWith('apis', 'desktop.js'));
});

it('knows an app that uses the network without a server of its own', () => {
  for (const code of ['await fetch("https://api.example.com")', 'globalThis.fetch(url)', 'new WebSocket(url)', 'a(fetch,[u],[],!0)', 'const f=new FormData', 'a(Blob,[[text]],[0])']) {
    expect([code, usesNetwork(code)]).toEqual([code, true]);
  }
  for (const code of ['store.fetch(1)', 'prefetch(1)', 'const names=["fetch","WebSocket"]', 'new BlobStore', 'a(blob,[1])']) {
    expect([code, usesNetwork(code)]).toEqual([code, false]);
  }
});

it('finds the languages an app names', () => {
  expect(namedLocales('day.toLocaleDateString("fr");new Intl.NumberFormat(["de-AT"]);const mine="en-GH";say("is","no");"utf-8"')).toEqual(['fr', 'de-AT', 'en-GH']);
  expect(namedLocales('a(b(day,"toLocaleDateString"),["fr",{month:"long"}],[],!0)')).toEqual(['fr']);
});
