/**
 * `auwla ios`'s own steps (`src/ios/`): the app's iPhone project, its icon, and what is read of a Mac's tools. Only a Mac builds
 * the project, which GitHub's does (`.github/workflows/ios.yml`).
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { NATIVE_APIS } from '../apis/index.ts';
import { NATIVE_ELEMENTS } from '../elements/index.ts';
import { checkReasons, nativeSettings } from '../src/build/native-config.ts';
import type { NativeConfig } from '../src/config.ts';
import { appIcon, write } from '../src/ios/app-icon.ts';
import { chosenSimulator, notOnIphone, questionLines } from '../src/ios/ios.ts';
import { questions, writeIosProject } from '../src/ios/ios-project.ts';
import { LYNX_VERSION } from '../src/ios/xcode-project.ts';

const PACKAGE = join(import.meta.dir, '..');

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A new project whose package is called `my_notes`, with a page. */
function projectFolder(): string {
  const root = mkdtempSync(join(tmpdir(), 'auwla-ios-'));
  folders.push(root);
  writeFileSync(join(root, 'package.json'), '{ "name": "my_notes" }');
  writeFileSync(join(root, 'app.bundle'), 'the page');
  return root;
}

const apisCalled = (...names: string[]) => NATIVE_APIS.filter(({ name }) => names.includes(name));

function writeFor(config: NativeConfig, names: readonly string[] = [], root = projectFolder()) {
  const project = writeIosProject({ root, settings: nativeSettings(root, config, undefined), bundle: join(root, 'app.bundle'), apis: apisCalled(...names) });
  return { root, ...project, read: (path: string) => readFileSync(join(project.folder, path), 'utf8') };
}

describe('the project', () => {
  it('has the page, the app around it, and only the native APIs the app uses', () => {
    const { folder, read, name, id } = writeFor({}, ['share', 'wakelock']);
    expect(name).toBe('my_notes');
    // Apple takes no `_` in an id.
    expect(id).toBe('dev.auwla.app.my-notes');
    expect(read('Page/app.bundle')).toBe('the page');
    expect(existsSync(join(folder, 'App/PageScreen.swift'))).toBe(true);
    // The elements have their files in folders of their own (`elements/<name>/ios/`), and the shared ones are the app's.
    expect(readdirSync(join(folder, 'App/Elements'))).toEqual(expect.arrayContaining(['Canvas.m', 'Canvas.h', 'Drawing.m', 'Letters.m', 'WebPage.m']));
    expect(readdirSync(join(folder, 'App/Apis')).sort()).toEqual(['ShareApi.swift', 'WakelockApi.swift']);
    expect(read('App/NativeApis.swift')).toContain(`= [
        "share": ShareApi.self,
        "wakelock": WakelockApi.self,
    ]`);
    expect(existsSync(join(folder, 'locale-data.js'))).toBe(false);
    expect(writeFor({}).read('App/NativeApis.swift')).toContain('= [:]');
  });

  it('names every file it is made of, and each thing in it that another one names is there', () => {
    const { folder, read } = writeFor({}, ['locales', 'files']);
    const file = read('my_notes.xcodeproj/project.pbxproj');
    const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((path) => path.replaceAll('\\', '/'));
    for (const path of paths.filter((one) => /\.(?:swift|m|h)$/.test(one))) {
      expect(file).toContain(`path = "${path.split('/').at(-1)}";`);
    }
    // What the page's languages are read with goes in as it is, and is not for a compiler.
    const inApp = /isa = "PBXResourcesBuildPhase";[^]*?files = \(([^]*?)\)/.exec(file)![1]!;
    const named = [...inApp.matchAll(/"(\w{24})"/g)].map(([, build]) => new RegExp(`\\b${build} = \\{\\s*isa = "PBXBuildFile";\\s*fileRef = "(\\w{24})"`).exec(file)![1]!);
    expect(named.map((number) => new RegExp(`\\b${number} = \\{[^}]*?path = "([^"]*)"`).exec(file)![1]).sort())
      .toEqual(['Assets.xcassets', 'Page', 'PrivacyInfo.xcprivacy', 'locale-data.js']);

    const there = new Set([...file.matchAll(/^\t\t(\w{24}) = \{/gm)].map(([, number]) => number));
    const asked = [...file.matchAll(/"([0-9A-F]{24})"/g)].map(([, number]) => number);
    expect(asked.length).toBeGreaterThan(50);
    expect(asked.filter((number) => !there.has(number))).toEqual([]);
  });

  it("tells the iPhone the app's name, version, and why it asks for what it asks", () => {
    const { read } = writeFor({
      name: 'Ama & Kofi',
      id: 'com.ama.cafe',
      version: '2.1.0',
      reasons: { location: 'To show the <nearest> café.' },
      ios: { team: 'A1B2C3D4E5' },
    }, ['location', 'unlock']);
    const plist = read('Info.plist');
    expect(plist).toContain('<key>CFBundleDisplayName</key>\n  <string>Ama &amp; Kofi</string>');
    expect(plist).toContain('<key>CFBundleShortVersionString</key>\n  <string>2.1.0</string>');
    expect(plist).toContain('<key>CFBundleVersion</key>\n  <string>2001000</string>');
    expect(plist).toContain('<key>NSLocationWhenInUseUsageDescription</key>\n  <string>To show the &lt;nearest&gt; café.</string>');
    expect(plist).toContain('<key>NSFaceIDUsageDescription</key>\n  <string>To see that it is you.</string>');
    // It never asks for the camera, and the App Store wonders about a reason for nothing.
    expect(plist).not.toContain('NSCamera');

    const project = read('my_notes.xcodeproj/project.pbxproj');
    expect(project).toContain('PRODUCT_BUNDLE_IDENTIFIER = "com.ama.cafe";');
    expect(project).toContain('DEVELOPMENT_TEAM = "A1B2C3D4E5";');
    expect(writeFor({}).read('my_notes.xcodeproj/project.pbxproj')).not.toContain('DEVELOPMENT_TEAM');
  });

  it('has the color behind the page in both looks, for the first moment too', () => {
    const { read } = writeFor({ background: { light: '#F7F7F4', dark: '#0d1512' }, edgeToEdge: true });
    expect(JSON.parse(read('Page/app.json'))).toEqual({ background: { light: '#f7f7f4', dark: '#0d1512' }, edgeToEdge: true });
    const { colors } = JSON.parse(read('Assets.xcassets/Background.colorset/Contents.json'));
    expect(colors.map((one: { color: { components: object } }) => one.color.components)).toEqual([
      { red: '0xf7', green: '0xf7', blue: '0xf4', alpha: '1.000' },
      { red: '0x0d', green: '0x15', blue: '0x12', alpha: '1.000' },
    ]);
  });

  it('is written again without touching what is the same, and without what the app no longer has', () => {
    const root = projectFolder();
    const first = writeFor({}, ['share', 'vibrate'], root);
    const screen = join(first.folder, 'App/PageScreen.swift');
    const before = statSync(screen).mtimeMs;
    writeFileSync(join(first.folder, 'kept.txt'), 'Xcode has files of its own here.');

    writeFileSync(join(root, 'app.bundle'), 'another page');
    const { folder, read } = writeFor({}, ['share'], root);
    expect(read('Page/app.bundle')).toBe('another page');
    expect(statSync(screen).mtimeMs).toBe(before);
    expect(readdirSync(join(folder, 'App/Apis'))).toEqual(['ShareApi.swift']);
    expect(existsSync(join(folder, 'kept.txt'))).toBe(true);
  });

  it('is made with the Lynx that the app is tried with', () => {
    expect(readFileSync(join(PACKAGE, 'ios/project.yml'), 'utf8')).toContain(`exactVersion: ${LYNX_VERSION}`);
    expect(readFileSync(join(PACKAGE, 'android/app/build.gradle.kts'), 'utf8')).toContain(`lynxVersion = "${LYNX_VERSION}"`);
  });

  it("compiles with any of the native APIs left out: none of them names another's class, nor does the app around them", () => {
    const swift = readdirSync(PACKAGE, { recursive: true, encoding: 'utf8' })
      .map((path) => path.replaceAll('\\', '/'))
      .filter((path) => /^(?:apis\/[\w-]+\/ios|ios\/App)\/.*\.swift$/.test(path) && path !== 'ios/App/NativeApis.swift');
    const classes = NATIVE_APIS.flatMap(({ swiftClass }) => swiftClass ?? []);
    const wrong = swift.flatMap((path) => {
      const code = readFileSync(join(PACKAGE, path), 'utf8').replace(/\/\*[^]*?\*\/|\/\/.*/g, '');
      return classes.filter((name) => !path.endsWith(`/${name}.swift`) && new RegExp(`\\b${name}\\b`).test(code)).map((name) => `${path} names ${name}`);
    });
    expect(swift.length).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
  });

  it("names Apple's class for the place only where the app uses it, as the App Store wants a reason for that", () => {
    const around = readdirSync(join(PACKAGE, 'ios/App'), { recursive: true, encoding: 'utf8' }).filter((path) => /\.(?:swift|m)$/.test(path));
    expect(around.filter((path) => /CoreLocation|CLLocation|AVCaptureDevice|LAContext/.test(readFileSync(join(PACKAGE, 'ios/App', path), 'utf8')))).toEqual([]);
  });
});

describe('what it says', () => {
  it('names what the iPhone does not have yet', () => {
    const elements = NATIVE_ELEMENTS.filter(({ name }) => name === 'webgl' || name === 'svg');
    expect(notOnIphone({ apis: apisCalled('push', 'share', 'letters'), elements, plugins: [] })).toEqual(['window.pushManager',"getContext('webgl')"]);
  });

  it('shows what the person is asked, and which reasons are not the app\'s own', () => {
    const asked = questions({ reasons: { location: 'To show the bikes near you.' } }, apisCalled('location', 'files', 'share'));
    expect(questionLines(asked)).toEqual([
      'The iPhone asks the person, and says why:',
      '  navigator.geolocation: "To show the bikes near you."',
      '  pickFiles and takePhoto: "To take a photo."',
      "Say it in your own words in native.config.ts: reasons: { files: '…' }. The App Store sends back an app whose reason does not say what it is for.",
    ]);
  });

  it('takes a reason for what only an iPhone asks', () => {
    const settings = nativeSettings(projectFolder(), { reasons: { files: 'To add a photo to a note.', unlock: 'To open your notes.' } }, undefined);
    expect(() => checkReasons(settings, [])).not.toThrow();
  });

  it('refuses a team that is none', () => {
    expect(() => nativeSettings(projectFolder(), { ios: { team: 'Ama Ltd' } }, undefined)).toThrow('`ios.team` must be the Team ID');
    expect(() => nativeSettings(projectFolder(), { ios: { teem: 'A1B2C3D4E5' } } as NativeConfig, undefined)).toThrow('there is no setting called "ios.teem". There are: team.');
  });
});

describe('the simulator', () => {
  const list = (...open: string[]) => JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-9-3': [{ udid: 'old', name: 'iPhone 6', state: 'Shutdown' }],
      'com.apple.CoreSimulator.SimRuntime.iOS-26-1': [
        { udid: 'ipad', name: 'iPad Pro', state: 'Booted' },
        { udid: 'pro', name: 'iPhone 17 Pro', state: 'Shutdown' },
        { udid: 'usual', name: 'iPhone 17', state: 'Shutdown' },
      ],
      'com.apple.CoreSimulator.SimRuntime.watchOS-26-1': [{ udid: 'watch', name: 'Apple Watch', state: 'Shutdown' }],
    },
  }, (_key, value) => (open.includes(value?.udid) ? { ...value, state: 'Booted' } : value));

  it('is the usual iPhone of the newest iOS, or the one that is open', () => {
    expect(chosenSimulator(list())).toEqual({ id: 'usual', name: 'iPhone 17' });
    expect(chosenSimulator(list('old'))).toEqual({ id: 'old', name: 'iPhone 6' });
    expect(chosenSimulator('{ "devices": {} }')).toBeUndefined();
  });
});

describe('the icon', () => {
  const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (name: string, data: Buffer) => {
    const [length, sum, body] = [Buffer.alloc(4), Buffer.alloc(4), Buffer.concat([Buffer.from(name), data])];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  /** A square PNG of colors with alpha, given by their place, whole or in the seven parts of an interlaced one. */
  const png = (size: number, colorAt: (x: number, y: number) => number[], isInterlaced = false) => {
    const passes = isInterlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
    const rows: number[] = [];
    for (const [left, top, across, down] of passes as [number, number, number, number][]) {
      for (let y = top; y < size; y += down) {
        if (left < size) rows.push(0);
        for (let x = left; x < size; x += across) rows.push(...colorAt(x, y));
      }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header.set([8, 6, 0, 0, isInterlaced ? 1 : 0], 8);
    return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
  };
  /** A pixel of the icon that was made, whose rows are each written as the difference to the one above. */
  const pixel = (icon: Buffer, x: number, y: number) => {
    const at = icon.indexOf('IDAT');
    const rows = inflateSync(icon.subarray(at + 4, at + 4 + icon.readUInt32BE(at - 4)));
    return [0, 1, 2].map((part) => {
      let value = 0;
      for (let row = 0; row <= y; row++) value = (value + rows[row * (1024 * 3 + 1) + 1 + x * 3 + part]!) & 0xff;
      return value;
    });
  };

  it('is 1024 pixels wide and high, with the background where it was seen through', () => {
    const icon = appIcon(png(512, (x) => (x < 256 ? [200, 40, 40, 255] : [200, 40, 40, 0])), '#102030');
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([1024, 1024]);
    // Eight bits each of red, green and blue, and no alpha.
    expect([icon[24], icon[25]]).toEqual([8, 2]);
    expect(pixel(icon, 100, 500)).toEqual([200, 40, 40]);
    expect(pixel(icon, 900, 500)).toEqual([0x10, 0x20, 0x30]);
  });

  it('reads an interlaced picture as the same one', () => {
    const colorAt = (x: number, y: number) => [x * 3, y * 3, (x + y) & 0xff, 255 - x];
    expect(appIcon(png(77, colorAt, true), '#ffffff').equals(appIcon(png(77, colorAt), '#ffffff'))).toBe(true);
  });

  it('is left as it is when it is right already, as ours is', () => {
    const right = write(new Uint8Array(1024 * 1024 * 3), 1024, 1024);
    expect(appIcon(right, '#ffffff')).toBe(right);
    const ours = readFileSync(join(PACKAGE, 'ios/icon.png'));
    expect(appIcon(ours, '#ffffff')).toBe(ours);
  });
});
