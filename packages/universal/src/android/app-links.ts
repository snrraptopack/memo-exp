/**
 * Links of the web that open the app (`links` in `native.config.ts`): someone presses https://yourapp.com/alert/7 in a message, and the
 * app opens at that page. Android calls them App Links.
 *
 * Android asks the website whether the app may do that: `/.well-known/assetlinks.json` has to name the app and the key it is signed
 * with. Until it does, the link opens the browser as before.
 *
 * https://developer.android.com/training/app-links
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { AppLink } from '../build/native-config.ts';
import type { SigningKey } from './android-key.ts';
import { keytoolOf, type Java } from './java.ts';

/**
 * What the app's manifest says of the links that open it, or nothing for an app without any. They come in at `LinkScreen.java`, which is
 * in a task of its own, so that it never becomes the first screen of the app's.
 */
export function linkScreen(links: readonly AppLink[]): string {
  if (links.length === 0) {
    return '';
  }
  return [
    '        <activity\n',
    '            android:name=".LinkScreen"\n',
    '            android:excludeFromRecents="true"\n',
    '            android:exported="true"\n',
    '            android:taskAffinity=""\n',
    '            android:theme="@android:style/Theme.NoDisplay">\n',
    linkFilters(links),
    '        </activity>\n',
  ].join('');
}

/** The links themselves. One part for each domain, as Android mixes what is in one. */
function linkFilters(links: readonly AppLink[]): string {
  return [...new Set(links.map(({ host }) => host))].map((host) => [
    '<intent-filter android:autoVerify="true">',
    '    <action android:name="android.intent.action.VIEW" />',
    '    <category android:name="android.intent.category.DEFAULT" />',
    '    <category android:name="android.intent.category.BROWSABLE" />',
    `    <data android:scheme="https" android:host="${host}" />`,
    ...links.filter((link) => link.host === host).flatMap(({ path }) => androidPaths(path)).map((path) => `    <data ${path} />`),
    '</intent-filter>',
  ].map((line) => `            ${line}\n`).join('')).join('');
}

/** A page's path as Android matches it. In its patterns `.` is any character, and `.*` any number of them. */
function androidPaths(path: string): string[] {
  const pattern = path.replace(/:\w+/g, '..*').replace(/\/\*$/, '/.*');
  const written = pattern === path ? `android:path="${path}"` : `android:pathPattern="${pattern}"`;
  // The website's address alone, https://yourapp.com, has no path for Android, not even a slash.
  return path === '/' || path === '/*' ? [written, 'android:path=""'] : [written];
}

/** The key's fingerprint, as Android's phones and Google Play write it: `14:6D:E9:…`. */
export function fingerprintOf(java: Java, key: SigningKey): string {
  const done = spawnSync(keytoolOf(java), ['-exportcert', '-keystore', key.keystore, '-alias', key.alias, '-storepass:env', 'AUWLA_KEYSTORE_PASSWORD'], {
    env: { ...process.env, AUWLA_KEYSTORE_PASSWORD: key.password },
    windowsHide: true,
  });
  if (done.status !== 0 || done.stdout.length === 0) {
    throw new Error(`auwla: the key in ${key.keystore} could not be read: ${String(done.stderr || done.stdout || done.error).trim()}`);
  }
  return createHash('sha256').update(done.stdout).digest('hex').toUpperCase().match(/../g)!.join(':');
}

/** What the website has to say, for the app called `id`, as the lines of `assetlinks.json`. */
export function assetLinks(id: string, fingerprint: string): string {
  return JSON.stringify([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: id, sha256_cert_fingerprints: [fingerprint] },
  }], null, 2);
}

/** What to tell the developer of a release about its links. */
export function linkAdvice(links: readonly AppLink[], id: string, fingerprint: string): string {
  const hosts = [...new Set(links.map(({ host }) => host))];
  return [
    `Links to ${hosts.join(' and ')} open the app once the website says that it may. Save this as`,
    `public/.well-known/assetlinks.json, and put your server online again:`,
    '',
    ...assetLinks(id, fingerprint).split('\n').map((line) => `  ${line}`),
    '',
    'Google Play signs the app with another key, its own. Before people get the app from there, add that key\'s',
    'SHA-256 fingerprint to the list. Play Console shows it on the page about app signing.',
    '',
  ].join('\n');
}
