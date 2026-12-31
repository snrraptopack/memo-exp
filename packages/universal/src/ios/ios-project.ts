/**
 * An app's own iPhone project, in `.auwla/ios/`:
 *
 *     <name>.xcodeproj/   what Xcode opens (`xcode-project.ts`)
 *     App/                the app around the page: this package's `ios/App/`, with the native APIs the app uses in `App/Apis/`,
 *                         and the elements with an iPhone's side of their own (`elements/<name>/ios/`) in `App/Elements/`
 *     Page/               the page, `app.bundle`, and what the app around it reads of `native.config.ts`, `app.json`
 *     Assets.xcassets/    the icon, and the color behind the page
 *     Info.plist          the app's name, version, and why it asks the person for what it asks
 *     build/              what Xcode made
 *
 * It is written again at each build. A file that is as it was is left alone, so Xcode builds only the others.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { NativeApi } from '../../apis/index.ts';
import { APIS_FOLDER, ELEMENTS_FOLDER, IOS_APP_FOLDER, IOS_ICON } from '../package-folders.ts';
import { appName } from '../commands/run-app.ts';
import { idOf } from '../commands/phone-app.ts';
import type { NativeSettings } from '../build/native-config.ts';
import { appIcon } from './app-icon.ts';
import { xcodeProject } from './xcode-project.ts';

/** The folders that hold nothing but what is written here, where a file of the last time must go. */
const OURS = ['App', 'Page', 'Assets.xcassets'];

export interface IosProject {
  readonly folder: string;
  /** Its name, and its scheme's, and the app's file's. */
  readonly name: string;
  readonly id: string;
}

export function writeIosProject({ root, settings, bundle, apis }: {
  readonly root: string;
  readonly settings: NativeSettings;
  /** The page's file. */
  readonly bundle: string;
  /** The native APIs that the app uses and that the iPhone has. */
  readonly apis: readonly NativeApi[];
}): IosProject {
  const folder = join(root, '.auwla', 'ios');
  const name = appName(root);
  const id = iphoneId(idOf(root, settings));

  const files = new Map<string, string | Buffer>();
  for (const path of filesIn(IOS_APP_FOLDER)) {
    files.set(`App/${path}`, readFileSync(join(IOS_APP_FOLDER, path)));
  }
  const add = (from: string, to: string) => {
    for (const path of filesIn(from)) {
      files.set(`${to}/${path}`, readFileSync(join(from, path)));
    }
  };
  for (const api of apis) {
    add(join(APIS_FOLDER, api.name, 'ios'), 'App/Apis');
  }
  // All of them, as `App/Elements/Elements.m` tells Lynx of each.
  for (const element of readdirSync(ELEMENTS_FOLDER)) {
    const from = join(ELEMENTS_FOLDER, element, 'ios');
    if (existsSync(from)) {
      add(from, 'App/Elements');
    }
  }
  files.set('App/NativeApis.swift', nativeApis(apis));
  const made = [...files.keys()].sort();

  const resources = [...made.filter((path) => !isCode(path)), 'Assets.xcassets', 'Page'];
  if (apis.some((api) => api.name === 'locales')) {
    // What asks the phone for its languages runs the page's own code there (`apis/locales/ios/`).
    files.set('locale-data.js', readFileSync(join(APIS_FOLDER, 'locales', 'locale-data.js')));
    resources.push('locale-data.js');
  }

  files.set('Page/app.bundle', readFileSync(bundle));
  files.set('Page/app.json', JSON.stringify({ background: { light: settings.background, dark: settings.darkBackground }, edgeToEdge: settings.edgeToEdge }));
  for (const [path, content] of assets(settings)) {
    files.set(`Assets.xcassets/${path}`, content);
  }
  files.set('Info.plist', infoPlist(settings, apis));
  for (const [path, content] of xcodeProject({ name, id, sources: made.filter(isCode), resources, team: settings.appleTeam })) {
    files.set(path, content);
  }

  writeAll(folder, files);
  return { folder, name, id };
}

/** An id as Apple takes it, which has no `_`. */
export function iphoneId(id: string): string {
  return id.replaceAll('_', '-');
}

function isCode(path: string): boolean {
  return /\.(?:swift|m|h)$/.test(path);
}

/** The files in a folder and in those inside it, by their paths from there. */
function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1).replaceAll('\\', '/'));
}

/** Write the files that are not there as they are to be, and take away what is left of the last time. */
function writeAll(folder: string, files: ReadonlyMap<string, string | Buffer>): void {
  for (const [path, content] of files) {
    const file = join(folder, path);
    const bytes = Buffer.from(content);
    if (!existsSync(file) || !readFileSync(file).equals(bytes)) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
  }
  for (const path of OURS.flatMap((name) => filesIn(join(folder, name)).map((file) => `${name}/${file}`))) {
    if (!files.has(path)) {
      rmSync(join(folder, path));
    }
  }
}

/** The app's list of its native APIs, in place of the one with all of them. */
function nativeApis(apis: readonly NativeApi[]): string {
  return [
    '/** The native APIs this app uses, by the name the page calls each by. Written by `auwla ios`. */',
    'enum NativeApis {',
    ...(apis.length === 0 ? ['    static let all: [String: NativeApi.Type] = [:]'] : [
      '    static let all: [String: NativeApi.Type] = [',
      ...apis.map(({ name, swiftClass }) => `        "${name}": ${swiftClass}.self,`),
      '    ]',
    ]),
    '}',
    '',
  ].join('\n');
}

// ---- The icon and the color ----------------------------------------------------------------

function assets(settings: NativeSettings): Map<string, string | Buffer> {
  const info = { author: 'auwla', version: 1 };
  const json = (content: object) => JSON.stringify({ ...content, info }, null, 2);
  const color = (hex: string) => ({
    'color-space': 'srgb',
    components: { red: `0x${hex.slice(1, 3)}`, green: `0x${hex.slice(3, 5)}`, blue: `0x${hex.slice(5, 7)}`, alpha: '1.000' },
  });
  return new Map<string, string | Buffer>([
    ['Contents.json', json({})],
    ['AppIcon.appiconset/Contents.json', json({ images: [{ filename: 'icon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }] })],
    ['AppIcon.appiconset/icon.png', settings.icon === undefined ? readFileSync(IOS_ICON) : appIcon(readFileSync(settings.icon), settings.background)],
    ['Background.colorset/Contents.json', json({
      colors: [
        { idiom: 'universal', color: color(settings.background) },
        { idiom: 'universal', color: color(settings.darkBackground), appearances: [{ appearance: 'luminosity', value: 'dark' }] },
      ],
    })],
  ]);
}

// ---- What the iPhone reads of the app ---------------------------------------------------------

type Plist = string | boolean | readonly Plist[] | { readonly [key: string]: Plist };

function infoPlist(settings: NativeSettings, apis: readonly NativeApi[]): string {
  const portrait = 'UIInterfaceOrientationPortrait';
  const sideways = ['UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'];
  const values: Plist = {
    // Those in `$( )` are Xcode's to fill in.
    CFBundleDevelopmentRegion: '$(DEVELOPMENT_LANGUAGE)',
    CFBundleDisplayName: settings.name,
    CFBundleExecutable: '$(EXECUTABLE_NAME)',
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: '$(PRODUCT_NAME)',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: settings.version,
    CFBundleVersion: String(settings.versionCode),
    // HTTPS only, except with a server on the Mac being developed on, or beside it.
    NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
    UIApplicationSceneManifest: { UIApplicationSupportsMultipleScenes: false },
    // Without it the app gets a small screen with black above and below.
    UILaunchScreen: { UIColorName: 'Background' },
    UISupportedInterfaceOrientations: [portrait, ...sideways],
    // The App Store wants all four on an iPad.
    'UISupportedInterfaceOrientations~ipad': [portrait, `${portrait}UpsideDown`, ...sideways],
    ...Object.fromEntries(questions(settings, apis).map(({ key, reason }) => [key, reason])),
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${plist(values, '')}
</plist>
`;
}

/** What an iPhone asks the person as they use the app, with the reason it shows them. */
export function questions(settings: Pick<NativeSettings, 'reasons'>, apis: readonly NativeApi[]) {
  return apis.flatMap(({ name, title, iphoneAsks }) => (
    iphoneAsks === undefined ? [] : [{ name, title, key: iphoneAsks.key, reason: settings.reasons[name] ?? iphoneAsks.otherwise, isOwn: settings.reasons[name] !== undefined }]
  ));
}

function plist(value: Plist, indent: string): string {
  if (typeof value === 'boolean') {
    return `${indent}<${value}/>`;
  }
  if (typeof value === 'string') {
    return `${indent}<string>${xmlText(value)}</string>`;
  }
  const deeper = `${indent}  `;
  if (Array.isArray(value)) {
    return `${indent}<array>\n${(value as readonly Plist[]).map((one) => `${plist(one, deeper)}\n`).join('')}${indent}</array>`;
  }
  const entries = Object.entries(value).map(([key, one]) => `${deeper}<key>${xmlText(key)}</key>\n${plist(one, deeper)}\n`);
  return `${indent}<dict>\n${entries.join('')}${indent}</dict>`;
}

function xmlText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
