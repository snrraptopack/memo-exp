/**
 * The iPhone app must not fall behind the Android app unseen. Whatever Android has is in `ios/compared.ts`, with the file that
 * does it on the iPhone, or with what is missing there.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { CLASSES, type Compared, FEATURES, MESSAGES } from '../ios/compared.ts';

const PACKAGE = join(import.meta.dir, '..');
const JAVA = join(PACKAGE, 'android', 'app', 'src', 'main', 'java');
const APP = join(PACKAGE, 'ios', 'App');

/** The messages that a host's code takes from the page: the texts of its `case`s. */
function messagesIn(path: string): string[] {
  const cases = readFileSync(path, 'utf8').match(/^\s*case ".*:/gm) ?? [];
  return cases.flatMap((line) => [...line.matchAll(/"([^"]+)"/g)].map(([, name]) => name!));
}

/** The files that the list names and the iPhone app does not have. */
function lost(list: Readonly<Record<string, Compared>>): string[] {
  return Object.values(list).flatMap((entry) => ('in' in entry && !existsSync(join(APP, entry.in)) ? [entry.in] : []));
}

describe('the iPhone app beside the Android app', () => {
  test('every class of the Android app is in ios/compared.ts, and no other', () => {
    const classes = readdirSync(JAVA, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.java'))
      .map((path) => basename(path, '.java'));

    expect(Object.keys(CLASSES).sort()).toEqual(classes.sort());
    expect(lost(CLASSES)).toEqual([]);
  });

  test('every phone feature of Android is in it too', () => {
    const apis = join(PACKAGE, 'apis');
    const features = readdirSync(apis).filter((name) => existsSync(join(apis, name, 'android')));

    expect(Object.keys(FEATURES).sort()).toEqual(features.sort());
    expect(lost(FEATURES)).toEqual([]);
  });

  test('the iPhone takes each message that Android takes from a page, or it says why not', () => {
    const android = messagesIn(join(JAVA, 'dev', 'auwla', 'host', 'HostBridgeModule.java'));
    const iphone = new Set(messagesIn(join(APP, 'PageScreen.swift')));

    expect(android).toContain('network-request');
    expect(android.filter((name) => !iphone.has(name)).sort()).toEqual(Object.keys(MESSAGES).sort());
  });
});
