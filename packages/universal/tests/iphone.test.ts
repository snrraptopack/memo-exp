/**
 * The iPhone app must not fall behind the Android app unseen. Whatever Android has is in `ios/compared.ts`, with the file that
 * does it on the iPhone, or with what is missing there.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { NATIVE_APIS } from '../apis/index.ts';
import { CLASSES, type Compared, ELEMENTS, FEATURES, MESSAGES, START } from '../ios/compared.ts';

const PACKAGE = join(import.meta.dir, '..');
const JAVA = join(PACKAGE, 'android', 'app', 'src', 'main', 'java');
const APP = join(PACKAGE, 'ios', 'App');

/** The messages that a host's code takes from the page: the texts of its `case`s. */
function messagesIn(path: string): string[] {
  const cases = readFileSync(path, 'utf8').match(/^\s*case ".*:/gm) ?? [];
  return cases.flatMap((line) => [...line.matchAll(/"([^"]+)"/g)].map(([, name]) => name!));
}

/** The names in what a host gives the page as it starts, each found by `name` in its `startData()`. */
function startsWith(path: string, name: RegExp): string[] {
  const [, body = ''] = /^ {4}private (?:func|String) startData\(\)(.*?)^ {4}\}/ms.exec(readFileSync(path, 'utf8')) ?? [];
  return [...body.matchAll(name)].map(([, found]) => found!);
}

/** The files that the list names and that are not there. */
function lost(list: Readonly<Record<string, Compared>>, folderOf = (_name: string) => APP): string[] {
  return Object.entries(list).flatMap(([name, entry]) => ('in' in entry && !existsSync(join(folderOf(name), entry.in)) ? [entry.in] : []));
}

describe('the iPhone app beside the Android app', () => {
  test('every class of the Android app is in ios/compared.ts, and no other', () => {
    const classes = readdirSync(JAVA, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.java'))
      .map((path) => basename(path, '.java'));

    expect(Object.keys(CLASSES).sort()).toEqual(classes.sort());
    expect(lost(CLASSES)).toEqual([]);
  });

  test.each([
    ['phone feature', 'apis', FEATURES],
    ['element', 'elements', ELEMENTS],
  ])('every %s of Android is in it too', (_what, folder, list) => {
    const all = join(PACKAGE, folder);
    const names = readdirSync(all).filter((name) => existsSync(join(all, name, 'android')));

    expect(Object.keys(list).sort()).toEqual(names.sort());
    expect(lost(list, (name) => join(all, name, 'ios'))).toEqual([]);
  });

  test('what belongs to one element is in its folder, on the iPhone as on Android', () => {
    // `App/Elements/` is for what several of them share. The app's own parts have no folder in `elements/`.
    const shared = readdirSync(join(APP, 'Elements')).filter((name) => name.endsWith('.m')).map((name) => basename(name, '.m'));
    const elements = join(PACKAGE, 'elements');
    const own = readdirSync(elements).filter((name) => existsSync(join(elements, name, 'ios')));

    expect(shared.sort()).toEqual(['Elements', 'Fields', 'Letters', 'PictureStore', 'Spoken', 'TouchAction', 'Words']);
    expect(own.sort()).toEqual(Object.entries(ELEMENTS).flatMap(([name, entry]) => ('in' in entry ? [name] : [])).sort());
  });

  test('each phone feature that the iPhone has is among those the test app is made with', () => {
    const made = readFileSync(join(PACKAGE, 'ios', 'Host', 'NativeApis.swift'), 'utf8').matchAll(/"([\w-]+)": (\w+)\.self/g);

    expect(Object.fromEntries([...made].map(([, name, type]) => [name!, `${type}.swift`]))).toEqual(
      Object.fromEntries(Object.entries(FEATURES).flatMap(([name, entry]) => ('in' in entry ? [[name, entry.in]] : []))),
    );
  });

  test('and `auwla ios` puts the same ones in an app', () => {
    expect(Object.fromEntries(NATIVE_APIS.flatMap(({ name, swiftClass }) => (swiftClass === undefined ? [] : [[name, `${swiftClass}.swift`]])))).toEqual(
      Object.fromEntries(Object.entries(FEATURES).flatMap(([name, entry]) => ('in' in entry ? [[name, entry.in]] : []))),
    );
  });

  test('every comment in its Swift ends, which a `/*` inside one keeps from ending', () => {
    // Swift counts them, unlike Java. Only a Mac builds the app, so nothing here would say so.
    const swift = readdirSync(PACKAGE, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.swift') && !path.includes('node_modules') && !path.startsWith('dist'));
    const open = swift.filter((path) => {
      let depth = 0;
      for (const [mark] of readFileSync(join(PACKAGE, path), 'utf8').matchAll(/"(?:[^"\\\n]|\\.)*"|\/\/.*|\/\*|\*\//g)) {
        if (mark === '/*') depth += 1;
        else if (mark === '*/') depth -= 1;
      }
      return depth !== 0;
    });

    expect(swift.length).toBeGreaterThan(20);
    expect(open).toEqual([]);
  });

  test('a page starts with the same on both, or it says why not', () => {
    const android = startsWith(join(JAVA, 'dev', 'auwla', 'host', 'MainActivity.java'), /\.put\("(\w+)"/g);
    const iphone = new Set(startsWith(join(APP, 'PageScreen.swift'), /^\s*"(\w+)":/gm));

    expect(android).toContain('cookies');
    expect(android.filter((name) => !iphone.has(name)).sort()).toEqual(Object.keys(START).sort());
  });

  test('the iPhone takes each message that Android takes from a page, or it says why not', () => {
    const android = messagesIn(join(JAVA, 'dev', 'auwla', 'host', 'HostBridgeModule.java'));
    const iphone = new Set(messagesIn(join(APP, 'PageScreen.swift')));

    expect(android).toContain('network-request');
    expect(android.filter((name) => !iphone.has(name)).sort()).toEqual(Object.keys(MESSAGES).sort());
  });
});
