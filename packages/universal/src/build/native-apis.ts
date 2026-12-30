/**
 * Which of the APIs that a native app needs its host for (`apis/index.ts`) an app uses.
 *
 * An app gets only those: their code in the bundle, their Java in the Android app and their
 * permissions in its manifest. Nobody lists them. The build looks for each in the finished bundle,
 * where only code that runs is left, the app's own and its libraries' alike (`usedNativeApis`), and
 * then builds again with those in it (`native-build.ts`).
 */
import { NATIVE_APIS, type NativeApi } from '../../apis/index.ts';

/**
 * The languages `code` names where it writes a date or a number, such as `toLocaleDateString('en-GB')`,
 * and any text that is a language of a country. A page carries these beside the person's own.
 */
export function namedLocales(code: string): string[] {
  const asked = /(?:DateTimeFormat|NumberFormat|PluralRules|RelativeTimeFormat|toLocale(?:Date|Time)?String)(?:\s*\(|["'`]\s*\)\s*,)\s*\[?\s*["'`]([a-zA-Z-]{2,})["'`]/g;
  const written = /["'`]([a-z]{2,3}-[A-Z]{2})["'`]/g;
  return [...new Set([asked, written].flatMap((pattern) => Array.from(code.matchAll(pattern), ([, tag]) => tag!)))];
}

/** The APIs `code` uses, leaving out the ones the app's `native.config.ts` says it does not want. */
export function usedNativeApis(code: string, leaveOut: readonly string[] = []): NativeApi[] {
  const used = NATIVE_APIS.filter(({ name, usedAs: { members = [], global, text, pattern } }) => (
    !leaveOut.includes(name) && (
      members.some((member) => usesMember(code, member))
      || (global !== undefined && usesGlobal(code, global))
      || (text !== undefined && code.includes(text))
      || pattern?.test(code) === true
    )
  ));
  const needed = new Set(used.flatMap(({ needs = [] }) => needs));
  return NATIVE_APIS.filter((api) => used.includes(api) || needed.has(api.name));
}

/** An Android permission the app has, and why. */
export interface NeededPermission {
  /** Its name, without `android.permission.`. */
  readonly name: string;
  /** What the app uses that needs it: `navigator.geolocation`. */
  readonly usedBy: string;
  /** Whether the person is asked for it. */
  readonly asks: boolean;
  /** The app's files that use it. None where only a library does. */
  readonly files: readonly string[];
}

/** The permissions that `apis` need in an app with this finished code. `files` has the app's own modules, by their paths. */
export function neededPermissions(apis: readonly NativeApi[], code: string, files: ReadonlyMap<string, string> = new Map()): NeededPermission[] {
  return apis.flatMap((api) => {
    const uses = (text: string) => usedNativeApis(text).includes(api) || text.includes(`@auwla/universal/${api.name}`);
    const filesWith = (test: (text: string) => boolean) => [...new Set([...files].filter(([, text]) => test(text)).map(([path]) => authored(path)))];
    const said = { usedBy: api.title, asks: api.asks === true };
    return [
      ...api.permissions.map((name) => ({ name, ...said, files: filesWith(uses) })),
      ...(api.permissionsWhen ?? [])
        .filter(({ pattern }) => pattern.test(code))
        .map(({ name, pattern }) => ({ name, ...said, files: filesWith((text) => pattern.test(text)) })),
    ];
  });
}

/**
 * Stop where the app uses something sensitive that its `native.config.ts` does not allow. `needed` are the permissions its APIs need
 * (`neededPermissions`), and `allowed` those the developer wrote down.
 */
export function checkSensitive(apis: readonly NativeApi[], needed: readonly NeededPermission[], allowed: readonly string[]): void {
  for (const { name, title, sensitive = [] } of apis) {
    const missing = sensitive.filter((permission) => !allowed.includes(permission));
    if (missing.length > 0) {
      const files = needed.find((permission) => permission.name === missing[0])?.files ?? [];
      throw new Error(`auwla: ${title}, ${filesOf(files)}, needs ${missing.join(' and ')}, and a store wants to know why.\n`
        + `Fix: If your app should have it, add this to native.config.ts: android: { permissions: [${[...allowed, ...missing].map((permission) => `'${permission}'`).join(', ')}] }\n`
        + `If not, leave it out: leaveOut: ['${name}']`);
    }
  }
}

/** The file a developer wrote, for one that the compiler wrote: `src/Map.auwla` for `./src/Map.aw.auwla`, and for `./src/Map.aw-Board.auwla`. */
export function authored(path: string): string {
  return path.replace(/^\.\//, '').replace(/\.aw(?:-[\w$]+)?(\.[^./]+)$/, '$1');
}

/** What to say of them as the app is built, for a developer to see where each comes from. */
export function permissionLines(permissions: readonly NeededPermission[]): string[] {
  const width = Math.max(...permissions.map(({ name }) => name.length));
  return permissions.map(({ name, usedBy, asks, files }) => (
    `  ${name.padEnd(width)}  ${usedBy}, ${filesOf(files)}${asks ? '' : ' (given without asking)'}`
  ));
}

/** Where something is used: `in src/Map.auwla`. No file of the app's has it when only a library does. */
function filesOf(files: readonly string[]): string {
  return files.length === 0 ? 'in a library' : `in ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`;
}

/*
 * Where a component shows what a call gives, Auwla follows the call's reads, and its compiled code hands
 * the receiver and the method's name to the runtime instead of calling it there. So each search below
 * looks for this form too, `m` being any name:
 *
 *     day.toLocaleDateString('en-GB')   →   m(m(day, "toLocaleDateString"), ["en-GB"])
 *     crypto.randomUUID()               →   m(m(crypto, "randomUUID"), [])
 *     fetch(url)                        →   m(fetch, [url])
 *     new Blob(parts)                   →   m(Blob, [parts])
 */

/** The web's names that come with the network (`lynx/web-platform/network.ts`), used with `new`. */
const NETWORK_CLASSES = ['Blob', 'File', 'FormData', 'Headers', 'ReadableStream', 'Request', 'Response', 'WebSocket'];

/** Whether `code`, an app's bundle without the network, calls `fetch`, makes one of the network's own things, or names an SVG that is fetched to be drawn. */
export function usesNetwork(code: string): boolean {
  return /(?<![\w$.])fetch\s*\(|[(,]\s*fetch\s*[,)]|\b(?:globalThis|window|self)\s*\.\s*fetch\b/.test(code)
    || /["'`](?!data:)[^"'`\s]+\.svg(?:[?#][^"'`\s]*)?["'`]/.test(code)
    || new RegExp(`(?:\\bnew\\s+(?:(?:globalThis|window|self)\\s*\\.\\s*)?(?:${NETWORK_CLASSES.join('|')})\\b|\\(\\s*(?:${NETWORK_CLASSES.join('|')})\\s*,\\s*\\[)`).test(code);
}

/**
 * Whether `code` uses the global called `name`, and has no variable of its own by that name:
 * `new Notification(…)`, `Notification.permission`, `typeof Notification`.
 */
function usesGlobal(code: string, name: string): boolean {
  const used = new RegExp(`\\bnew\\s+(?:(?:globalThis|window|self)\\s*\\.\\s*)?${name}\\b|(?<![\\w$.])${name}\\s*\\.|\\b(?:globalThis|window|self)\\s*\\.\\s*${name}\\b|\\btypeof\\s+${name}\\b|\\(\\s*${name}\\s*,\\s*["'\`[]`);
  const own = new RegExp(`\\b(?:class|function|const|let|var)\\s+${name}\\b`);
  return used.test(code) && !own.test(code);
}

/**
 * Whether `code` uses `navigator.<member>`, in any of the ways it is written:
 *
 *     navigator.share(…)     navigator?.share     navigator['share']
 *     'share' in navigator
 *     const { share } = navigator
 *
 * The bundle's own rewriting of `?.` adds two more, with a name `t` of its making:
 *
 *     navigator.share?.(…)     →   (t = navigator).share
 *     navigator?.share         →   null == (t = navigator) ? void 0 : t.share
 */
function usesMember(code: string, member: string): boolean {
  return new RegExp([
    `\\bnavigator\\s*(?:\\?\\.|\\.)\\s*${member}\\b`,
    `\\bnavigator\\s*,\\s*["'\`]${member}["'\`]`,
    `\\bnavigator\\s*(?:\\?\\.)?\\s*\\[\\s*["'\`]${member}["'\`]\\s*\\]`,
    `["'\`]${member}["'\`]\\s*in\\s+(?:[\\w$]+\\.)?navigator\\b`,
    `\\{[^{}]*\\b${member}\\b[^{}]*\\}\\s*=\\s*(?:[\\w$]+\\.)?navigator\\b`,
    `=\\s*(?:[\\w$]+\\.)?navigator\\s*\\)\\s*\\.\\s*${member}\\b`,
    `([\\w$]+)\\s*=\\s*(?:[\\w$]+\\.)?navigator\\s*\\)[^;{}]{0,80}\\b\\1\\.${member}\\b`,
  ].join('|')).test(code);
}
