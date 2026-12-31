/** Which native APIs an app uses (`src/build/native-apis.ts`), found in its bundled code. */
import { expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NATIVE_APIS } from '../apis/index.ts';
import { NATIVE_ELEMENTS } from '../elements/index.ts';
import { checkSensitive, namedLocales, neededPermissions, permissionLines, usedNativeApis, usesByOtherNames, usesNetwork } from '../src/build/native-apis.ts';

const used = (code: string, leaveOut?: readonly string[]) => usedNativeApis(code, leaveOut).map(({ name }) => name);

it.each([
  ['navigator.clipboard.writeText("x")', ['clipboard']],
  ['globalThis.navigator?.share({url})', ['share']],
  ['navigator.vibrate?.(10)', ['vibrate']],
  ["if('wakeLock'in navigator)await navigator.wakeLock.request('screen')", ['wakelock']],
  ['navigator.contacts.select(["tel"])', ['contacts']],
  ['(await navigator.getBattery()).level', ['battery']],
  ['window.navigator["share"](data)', ['share']],
  ['if("canShare"in navigator)show()', ['share']],
  // `?.`, as the bundler rewrites it.
  ['null===(e=(t=navigator).vibrate)||void 0===e||e.call(t,12)', ['vibrate']],
  ['null===(e=navigator)||void 0===e?void 0:e.share({url:u})', ['share']],
  ['const{clipboard:c,share}=navigator;', ['clipboard', 'share']],
  // By another name, as an app has it that adds to its types, and as the bundler writes that.
  ['const nav = navigator;\nasync function copy() { await nav.clipboard.writeText("}"); }\nconst go = () => "share" in nav;', ['clipboard', 'share']],
  ['var e=1,t=window.navigator,n=2;a(b(b(t,"wakeLock"),"request"),["screen"])', ['wakelock']],
  ['navigator.geolocation.getCurrentPosition(show)', ['location']],
  // While the app is hidden, the phone shows the person a notification for it.
  ['navigator.geolocation.watchPosition(show,null,{whileHidden:"Ama sees you"})', ['location', 'location-hidden', 'notification']],
  ['options.whileHidden=text;navigator.geolocation.watchPosition(show,null,options)', ['location', 'location-hidden', 'notification']],
  // Only read, as this package's own page does.
  ['const t=o.whileHidden;navigator.geolocation.watchPosition(a,b,o);if(o.whileHidden===t)keep(o.whileHidden)', ['location']],
  ['if("granted"===Notification.permission)new Notification("Hi")', ['notification']],
  ['"undefined"!=typeof Notification', ['notification']],
  // What a server sends is shown as one.
  ['"pushManager"in window&&await window.pushManager.subscribe(options)', ['notification', 'push']],
  ['globalThis.Notification?.requestPermission()', ['notification']],
  ['new Intl.DateTimeFormat("en-GB")', ['locales']],
  ['total.toLocaleString()', ['locales']],
  ['day.toLocaleDateString("fr")', ['locales']],
  ['const id=crypto.randomUUID()', ['random']],
  ['Promise.reject(Error("auwla: [auwla-unlock] this device…"))', ['unlock']],
  ['navigator.permissions.query({name:"geolocation"})', ['permissions']],
  ['Promise.reject(Error("auwla: [auwla-permissions] this device…"))', ['permissions']],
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
  ['document.createElement("img")', ['pictures']],
  ['a(b(document,"createElement"),["img"],[],!0)', ['pictures']],
  ['await createImageBitmap(file)', ['pictures']],
  ['pen.fillText("Hi",0,0);pen.measureText("Hi")', ['letters']],
  ['b.onclick=()=>{window.minimize()}', ['window']],
  ['a(b(window,"close"),[],[],!0)', ['window']],
])('finds what %s uses', (code, expected) => {
  expect(used(code)).toEqual(expected);
});

it.each([
  // The same words, about something else.
  'post.share(); const share = 1; el.className = "share clipboard"',
  'navigator.sharepoint(); navigator.onLine; myNavigator.share()',
  'const { share } = post; use(navigator)',
  '(t=navigator).onLine;t=post;t.share()',
  'function a(){const t=navigator;return t.onLine}function b(t){return t.share()}const n=navigator;x.n.share()',
  'if(file.download===done)download(file);const text="download"',
  'class Notification{}new Notification(1);app.Notification.x;new NotificationList',
  'dialog.close();pen.restore();const w=window;w.closed;window.closed',
  'new ImageData(1,1);createElement("canvas");pen.fillRect(0,0,1,1);const names=["img"]',
])('finds nothing in %s', (code) => {
  expect(used(code)).toEqual([]);
});

it('follows `navigator` by the name that a module gives it, for itself and for others', () => {
  const inFiles = (...codes: string[]) => used(usesByOtherNames(new Map(codes.map((code, index) => [`./src/${index}.auwla`, code]))));
  // As the compiler has a module's own variable read, in what is only a letter in the bundle.
  expect(inFiles('const nav = navigator;\nconst ask = () => f(_read_nav().geolocation.getCurrentPosition(a, b));')).toEqual(['location']);
  const other = "import { nav } from './0';\nnav.vibrate(1);";
  expect(inFiles('export const nav = navigator;', other)).toEqual(['vibrate']);
  expect(inFiles('const nav = navigator;\nexport { nav, _read_nav };', other)).toEqual(['vibrate']);
  expect(inFiles('const nav = navigator;', other)).toEqual([]);
  expect(inFiles('const nav = links;\nnav.share();')).toEqual([]);
});

it('leaves out what the app says it does not want', () => {
  expect(used('navigator.share(); navigator.vibrate(1)', ['vibrate'])).toEqual(['share']);
  // But not what another one that it uses is built on.
  expect(used('pushManager.getSubscription()', ['notification'])).toEqual(['notification', 'push']);
  expect(used('pushManager.getSubscription()', ['push'])).toEqual([]);
});

it('asks for the exact place only for an app that wants it', () => {
  const names = (code: string) => neededPermissions(usedNativeApis(code), code).map(({ name }) => name);
  const rough = ['ACCESS_COARSE_LOCATION'];
  const exact = ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'];
  const ask = (options: string) => `navigator.geolocation.getCurrentPosition(a,b,${options})`;
  for (const code of [ask('{}'), ask('{enableHighAccuracy:false,timeout:1}'), ask('{timeout:1,enableHighAccuracy:!1}'),
    ask('{ enableHighAccuracy: false }'), `${ask('o')};o.enableHighAccuracy = false`, `${ask('o')};if (o.enableHighAccuracy === true) {}`,
    // Only read, as this package's own page does.
    `${ask('t')};send({precise:!0===t.enableHighAccuracy,age:1});send({precise:t.enableHighAccuracy})`]) {
    expect([code, names(code)]).toEqual([code, rough]);
  }
  for (const code of [ask('{enableHighAccuracy:!0}'), ask('{ enableHighAccuracy: true }'), ask('{"enableHighAccuracy":exact}'), ask('{enableHighAccuracy}'),
    `${ask('o')};o.enableHighAccuracy=!0`]) {
    expect([code, names(code)]).toEqual([code, exact]);
  }
  // Nothing about the place at all.
  expect(names('navigator.vibrate(1);const o={enableHighAccuracy:!0}')).toEqual(['VIBRATE']);

  const own = readFileSync(join(import.meta.dir, '../apis/location/page.ts'), 'utf8');
  expect(names(`navigator.geolocation;${own.slice(own.indexOf('export function'))}`)).toEqual(rough);
});

it('says which file each permission comes from', () => {
  const files = new Map([
    // As the compiler names what it wrote for a file, and once more for a route of it.
    ['./src/Map.aw.auwla', 'navigator.geolocation.watchPosition(show, fail, { enableHighAccuracy: true })'],
    ['./src/Map.aw-Board.auwla', 'navigator.geolocation.watchPosition(show, fail, { enableHighAccuracy: true })'],
    ['src/Near.auwla','navigator.geolocation.getCurrentPosition(show)'],
    ['src/Lock.auwla', "import { unlock } from '@auwla/universal/unlock';"],
  ]);
  const code = `${[...files.values()].join(';')};"[auwla-unlock]";navigator.vibrate(1)`;
  expect(permissionLines(neededPermissions(usedNativeApis(code), code, files))).toEqual([
    '  VIBRATE                 navigator.vibrate, in a library (given without asking)',
    '  ACCESS_COARSE_LOCATION  navigator.geolocation, in src/Map.auwla, src/Near.auwla',
    '  ACCESS_FINE_LOCATION    navigator.geolocation, in src/Map.auwla',
    '  USE_BIOMETRIC           unlock, in src/Lock.auwla (given without asking)',
  ]);
});

it('stops at something sensitive until the app allows it, and says where it is used', () => {
  const code = 'navigator.geolocation.watchPosition(show, fail, { whileHidden: text })';
  const check = (files: Map<string, string>, allowed: string[], leaveOut: string[] = []) => () => {
    const apis = usedNativeApis(code, leaveOut);
    checkSensitive(apis, neededPermissions(apis, code, files), allowed);
  };
  expect(check(new Map([['./src/Trip.aw.auwla', code]]), ['READ_CONTACTS'])).toThrow(
    'auwla: watchPosition with whileHidden, in src/Trip.auwla, needs FOREGROUND_SERVICE_LOCATION, and a store wants to know why.\n'
    + "Fix: If your app should have it, add this to native.config.ts: android: { permissions: ['READ_CONTACTS', 'FOREGROUND_SERVICE_LOCATION'] }\n"
    + "If not, leave it out: leaveOut: ['location-hidden']",
  );
  expect(check(new Map(), [])).toThrow('watchPosition with whileHidden, in a library, needs');
  expect(check(new Map(), ['FOREGROUND_SERVICE_LOCATION'])).not.toThrow();
  expect(check(new Map(), [], ['location-hidden'])).not.toThrow();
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
