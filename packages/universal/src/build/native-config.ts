/**
 * Reading an app's `native.config.ts` (`config.ts`), for the native commands and builds: each
 * setting checked, and with its default where the file leaves it out.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { NativeConfig } from '../config.ts';
import { NATIVE_APIS } from '../../apis/index.ts';
import { appName } from '../commands/run-app.ts';

/** The names the file may have, the first one found winning. */
const CONFIG_FILES = ['native.config.ts', 'native.config.js', 'native.config.mjs'];

/** Every setting `native.config.ts` may have, to catch a misspelled one. */
const SETTINGS = new Set(['name', 'id', 'version', 'icon', 'server', 'links', 'background', 'edgeToEdge', 'keepData', 'leaveOut', 'plugins', 'reasons', 'desktop', 'android', 'ios']);
const DESKTOP_SIZES = ['width', 'height', 'minWidth', 'minHeight'] as const;
const DESKTOP_SETTINGS = new Set([...DESKTOP_SIZES, 'titleBar']);
const ANDROID_SETTINGS = new Set(['versionCode', 'permissions']);
const IOS_SETTINGS = new Set(['team']);
const SERVER_SETTINGS = new Set(['development', 'release']);

/** The size of the page as its window opens on a computer, about a phone's. */
const WINDOW_SIZE = { width: 480, height: 720 };

/** The most a part of a version may be, so each has three digits of the version code to itself. */
const LARGEST_VERSION_PART = 999;

/** The highest version code Google Play takes. */
const LARGEST_VERSION_CODE = 2_100_000_000;

/** A page that a link of the web opens in the app. */
export interface AppLink {
  /** The website's domain: `yourapp.com`. */
  readonly host: string;
  /** The page's path, as a route is written: `/alert/:id`, `/invite/*`. */
  readonly path: string;
}

/** The app's window on a computer. */
export interface DesktopWindow {
  readonly width: number;
  readonly height: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly titleBar: 'system' | 'none';
}

/** `keepData` in `native.config.ts`. */
export type KeepData = NonNullable<NativeConfig['keepData']>;

/** An app's native settings, checked and complete. */
export interface NativeSettings {
  /** The config file's name, or undefined when the app has none. */
  readonly file: string | undefined;
  /** The name people see. */
  readonly name: string;
  /** The app's own id, or undefined when it has not chosen one. */
  readonly id: string | undefined;
  readonly version: string;
  readonly versionCode: number;
  /** The icon's file, or undefined for Auwla's own. */
  readonly icon: string | undefined;
  /** The deployed server a release talks to, without a slash at its end. */
  readonly server: string | undefined;
  /** The deployed server to develop on. Undefined for the one started on this PC. */
  readonly developmentServer: string | undefined;
  /** The pages that links of the web open in the app. */
  readonly links: readonly AppLink[];
  readonly background: string;
  /** The background while the phone is set to dark: the same one unless the app gives another. */
  readonly darkBackground: string;
  readonly edgeToEdge: boolean;
  /** Whether the app keeps the last data it showed, and the version of that data where the app names one. */
  readonly keepData: KeepData;
  /** The native APIs the app does not want. */
  readonly leaveOut: readonly string[];
  readonly desktop: DesktopWindow;
  /** The packages that may bring native code. */
  readonly plugins: readonly string[];
  /** The Android permissions the developer has allowed, without `android.permission.`. */
  readonly androidPermissions: readonly string[];
  /** The team of the Apple account that signs the iPhone app. */
  readonly appleTeam: string | undefined;
  /** Why the app wants what the person has to allow, by the API's name. */
  readonly reasons: Readonly<Record<string, string>>;
}

/**
 * Read and check the app's `native.config.ts`. An app without one gets the defaults. Read again in
 * the same process, it gives what the file says by then.
 */
export async function readNativeConfig(root: string): Promise<NativeSettings> {
  const file = CONFIG_FILES.find((name) => existsSync(join(root, name)));
  if (file === undefined) {
    return nativeSettings(root, {}, undefined);
  }

  let loaded: { default?: unknown };
  try {
    // Node and Bun both run TypeScript as it is. A module is loaded once for each address, so the
    // time of the file's last change is part of it.
    const address = pathToFileURL(resolve(root, file));
    address.searchParams.set('changed', String(statSync(join(root, file)).mtimeMs));
    loaded = await import(address.href) as { default?: unknown };
  } catch (error) {
    throw new Error(`auwla: ${file} could not be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const config = loaded.default;
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error(`auwla: ${file} must export its settings: \`export default defineNative({ … })\`.`);
  }
  return nativeSettings(root, config, file);
}

/** Check `config`'s settings, and fill in the ones it leaves out. */
export function nativeSettings(root: string, config: NativeConfig, file: string | undefined): NativeSettings {
  /** Stop with what is wrong with a setting. */
  const refuse = (message: string): never => {
    throw new Error(`auwla: ${file ?? 'native.config.ts'}: ${message}`);
  };

  for (const name of Object.keys(config)) {
    if (!SETTINGS.has(name)) {
      refuse(`there is no setting called "${name}". There are: ${[...SETTINGS].join(', ')}.`);
    }
  }
  for (const name of Object.keys(config.desktop ?? {})) {
    if (!DESKTOP_SETTINGS.has(name)) {
      refuse(`there is no setting called "desktop.${name}". There are: ${[...DESKTOP_SETTINGS].join(', ')}.`);
    }
  }
  for (const name of Object.keys(config.android ?? {})) {
    if (!ANDROID_SETTINGS.has(name)) {
      refuse(`there is no setting called "android.${name}". There are: ${[...ANDROID_SETTINGS].join(', ')}.`);
    }
  }

  for (const name of Object.keys(config.ios ?? {})) {
    if (!IOS_SETTINGS.has(name)) {
      refuse(`there is no setting called "ios.${name}". There are: ${[...IOS_SETTINGS].join(', ')}.`);
    }
  }
  const appleTeam = config.ios?.team;
  if (appleTeam !== undefined && !/^[A-Z0-9]{10}$/.test(appleTeam)) {
    refuse('`ios.team` must be the Team ID of your Apple developer account, ten letters and digits, such as "A1B2C3D4E5". It is under Membership details at developer.apple.com/account.');
  }

  const { name, id, version = '1.0.0', background = '#ffffff', edgeToEdge = false, keepData = true, leaveOut = [], plugins = [], reasons = {} } = config;
  if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
    refuse('`name` must be the name people see, such as "My App".');
  }
  // Two parts or more, each starting with a letter: what Android takes as an id.
  if (id !== undefined && !/^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)+$/.test(id)) {
    refuse('`id` must be like "com.yourcompany.myapp": two or more parts, each a letter followed by letters, digits or _.');
  }
  const { light, dark } = typeof background === 'string' ? { light: background, dark: background } : background;
  if (![light, dark].every((color) => /^#[0-9a-fA-F]{6}$/.test(color))) {
    refuse('`background` must be a color as "#rrggbb", such as "#18181b", or two: { light: "#ffffff", dark: "#18181b" }.');
  }
  if (typeof edgeToEdge !== 'boolean') {
    refuse('`edgeToEdge` must be true or false.');
  }
  const hasVersion = typeof keepData === 'object' && keepData !== null && Object.keys(keepData).join() === 'version' && Number.isInteger(keepData.version);
  if (typeof keepData !== 'boolean' && !hasVersion) {
    refuse('`keepData` must be true, false, or { version: 2 }, with a whole number.');
  }

  const { titleBar = 'system', ...sizes } = config.desktop ?? {};
  for (const [name, size] of Object.entries(sizes)) {
    if (!Number.isInteger(size) || size < 1) {
      refuse(`\`desktop.${name}\` must be a whole number of pixels, such as 480.`);
    }
  }
  if (titleBar !== 'system' && titleBar !== 'none') {
    refuse("`desktop.titleBar` must be 'system', or 'none' for a page that draws its own.");
  }

  // One address is the release's.
  const servers = typeof config.server === 'object' && config.server !== null ? config.server : { release: config.server };
  for (const name of Object.keys(servers)) {
    if (!SERVER_SETTINGS.has(name)) {
      refuse(`there is no setting called "server.${name}". There are: ${[...SERVER_SETTINGS].join(', ')}.`);
    }
  }

  const server = servers.release === undefined ? undefined : serverAddress('server', servers.release, refuse);
  const { links = [] } = config;
  if (!Array.isArray(links)) {
    refuse('`links` must be a list of your pages, such as ["/alert/:id"].');
  }

  const apis = NATIVE_APIS.map((api) => api.name);
  for (const name of leaveOut) {
    if (!apis.includes(name)) {
      refuse(`\`leaveOut\` names "${name}", which is no native API. There are: ${apis.join(', ')}.`);
    }
  }

  if (!Array.isArray(plugins) || plugins.some((name) => typeof name !== 'string' || name === '')) {
    refuse('`plugins` must be a list of packages that may bring native code, such as ["auwla-contacts"].');
  }
  const androidPermissions = config.android?.permissions ?? [];
  if (!Array.isArray(androidPermissions) || androidPermissions.some((name) => typeof name !== 'string' || !/^[A-Za-z][\w.]*$/.test(name))) {
    refuse('`android.permissions` must be a list of Android\'s names, such as ["READ_CONTACTS"].');
  }

  // Whether there is something of each name is for `checkReasons`: a plugin may be called as one of our APIs is, such as `contacts`.
  for (const [name, reason] of Object.entries(reasons)) {
    if (typeof reason !== 'string' || reason.trim() === '') {
      refuse(`\`reasons.${name}\` must be a sentence for the person, such as "To show what is near you."`);
    }
  }

  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
  if (parts === undefined || parts.some((part) => part > LARGEST_VERSION_PART)) {
    refuse(`\`version\` must be three numbers, each ${LARGEST_VERSION_PART} at most, such as "1.4.0".`);
  }
  const [major, minor, patch] = parts as [number, number, number];
  const versionCode = config.android?.versionCode ?? major * 1_000_000 + minor * 1000 + patch;
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > LARGEST_VERSION_CODE) {
    refuse(`the version code must be a whole number from 1 to ${LARGEST_VERSION_CODE}. Set \`android.versionCode\`, or a \`version\` above 0.0.0.`);
  }

  return {
    file,
    name: name?.trim() ?? appName(root),
    id,
    version,
    versionCode,
    icon: config.icon === undefined ? undefined : iconFile(root, config.icon, refuse),
    server,
    developmentServer: servers.development === undefined ? undefined : serverAddress('server.development', servers.development, refuse),
    links: links.map((link) => appLink(link, server, refuse)),
    background: light.toLowerCase(),
    darkBackground: dark.toLowerCase(),
    edgeToEdge,
    keepData,
    leaveOut,
    desktop: { ...WINDOW_SIZE, ...sizes, titleBar },
    plugins,
    androidPermissions: [...new Set(androidPermissions.map((name) => name.replace(/^android\.permission\./, '')))],
    appleTeam,
    reasons: reasons as Readonly<Record<string, string>>,
  };
}

/** Refuse a reason for something the app has not: its name is misspelled. `plugins` are the names of those the app uses. */
export function checkReasons({ file, reasons }: NativeSettings, plugins: readonly string[]): void {
  // On either phone, as one file is for both.
  const known = [...NATIVE_APIS.filter((api) => api.asks === true || api.iphoneAsks !== undefined).map((api) => api.name), ...plugins];
  const unknown = Object.keys(reasons).find((name) => !known.includes(name));
  if (unknown !== undefined) {
    throw new Error(`auwla: ${file ?? 'native.config.ts'}: \`reasons\` names "${unknown}", which asks the person for nothing. There are: ${known.join(', ')}.`);
  }
}

/** The server's address, checked, without the slash a person may end it with. */
function serverAddress(setting: string, server: string, refuse: (message: string) => never): string {
  if (!URL.canParse(server) || !/^https?:$/.test(new URL(server).protocol)) {
    return refuse(`\`${setting}\` must be your server's address, such as "https://api.yourapp.com".`);
  }
  return server.replace(/\/+$/, '');
}

/** A page of `links`: a path on the app's server, or a whole address. */
function appLink(link: unknown, server: string | undefined, refuse: (message: string) => never): AppLink {
  const wrong = () => refuse(`\`links\` has ${JSON.stringify(link)}. Write a page as your routes are written, "/alert/:id" or "/invite/*", or its whole address, "https://yourapp.com/alert/:id".`);
  if (typeof link !== 'string') {
    return wrong();
  }
  const [, origin, path] = /^(https:\/\/[\w.-]+)?(\/.*)$/.exec(link) ?? wrong();
  // Each part a name or a parameter, and `*` only at the end: all that Android and an iPhone can match, too.
  if (!/^\/(?:(?::\w+|[\w.~%-]+)(?:\/(?=.)|$))*(?:\*$|$)/.test(path!)) {
    return wrong();
  }
  if (origin !== undefined) {
    return { host: new URL(origin).host, path: path! };
  }
  if (server === undefined) {
    return refuse(`\`links\` has "${link}", and there is no \`server\` to say which website that is on. Add it, or write the whole address: "https://yourapp.com${link}".`);
  }
  // The phone asks the website at its usual address whether the app may open its links, so one with a port has no answer.
  const { protocol, port, host } = new URL(server);
  if (protocol !== 'https:' || port !== '') {
    return refuse(`\`links\` has "${link}", and only a website with https and no port can have links that open an app. \`server\` is ${server}.`);
  }
  return { host, path: path! };
}

/** The icon's file, once it is a PNG a phone can show. */
function iconFile(root: string, icon: string, refuse: (message: string) => never): string {
  const file = resolve(root, icon);
  if (!existsSync(file)) {
    return refuse(`there is no icon at ${icon}.`);
  }

  // A PNG starts with its signature, then its width and height, at bytes 16 and 20.
  const bytes = readFileSync(file);
  if (bytes.length < 24 || bytes.toString('latin1', 1, 4) !== 'PNG') {
    return refuse(`${icon} is not a PNG picture.`);
  }
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (width !== height || width < 512) {
    return refuse(`${icon} is ${width} by ${height} pixels; the icon must be square, and 512 or more.`);
  }
  return file;
}
