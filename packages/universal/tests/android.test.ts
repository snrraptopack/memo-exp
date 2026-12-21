/**
 * `auwla android`'s own steps (`src/android.ts`): the app's Android project, and what it reads
 * from Java and `adb`. Building the project needs the Android SDK, so it is done where that is.
 */
import { afterAll, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applicationId, connectedPhones, javaVersion, toolsURL, writeProject } from '../src/android.ts';

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

it('writes the Android project with the bundle, the name and the SDK in it', () => {
  const root = mkdtempSync(join(tmpdir(), 'auwla-android-'));
  folders.push(root);
  const bundle = join(root, 'app.bundle');
  writeFileSync(bundle, 'first');
  const app = { root, name: 'my-notes', bundle, sdk: 'C:\\Users\\Ama\\Android\\Sdk' };

  const project = writeProject(app);
  expect(readFileSync(join(project, 'app/src/main/assets/app.bundle'), 'utf8')).toBe('first');
  expect(existsSync(join(project, 'app/src/main/java/dev/auwla/host/MainActivity.java'))).toBe(true);
  expect(existsSync(join(project, 'gradle/wrapper/gradle-wrapper.jar'))).toBe(true);
  expect(readFileSync(join(project, 'auwla.properties'), 'utf8'))
    .toBe('applicationId=dev.auwla.app.my_notes\nappName=my-notes\nversionCode=1\nversionName=1.0\n');
  // A properties file reads `\\` as one backslash.
  expect(readFileSync(join(project, 'local.properties'), 'utf8')).toBe('sdk.dir=C:\\\\Users\\\\Ama\\\\Android\\\\Sdk\n');

  // Written again: what Gradle built stays, and a source file the package dropped goes.
  mkdirSync(join(project, 'app/build'), { recursive: true });
  writeFileSync(join(project, 'app/build/kept'), '');
  writeFileSync(join(project, 'app/src/main/old.txt'), '');
  writeFileSync(bundle, 'second');
  writeProject(app);
  expect(readFileSync(join(project, 'app/src/main/assets/app.bundle'), 'utf8')).toBe('second');
  expect(existsSync(join(project, 'app/build/kept'))).toBe(true);
  expect(existsSync(join(project, 'app/src/main/old.txt'))).toBe(false);
});

it("makes an app id Android takes from any app's name", () => {
  expect(applicationId('Notes')).toBe('dev.auwla.app.notes');
  expect(applicationId('my-app.v2')).toBe('dev.auwla.app.my_app_v2');
  expect(applicationId('2048')).toBe('dev.auwla.app.app_2048');
});

it("reads Java's version, old and new", () => {
  expect(javaVersion('openjdk version "21.0.5" 2024-10-15 LTS')).toBe(21);
  expect(javaVersion('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "25" 2025-09-16')).toBe(25);
  expect(javaVersion('java version "1.8.0_401"')).toBe(8);
  expect(javaVersion('')).toBeUndefined();
});

it('reads the connected phones and their state', () => {
  const output = '* daemon started successfully\r\nList of devices attached\r\nR58M123\tdevice\r\nemulator-5554\tunauthorized\r\n\r\n';
  expect(connectedPhones(output)).toEqual([
    { serial: 'R58M123', state: 'device' },
    { serial: 'emulator-5554', state: 'unauthorized' },
  ]);
  expect(connectedPhones('List of devices attached\n\n')).toEqual([]);
});

it("names Google's download for each system", () => {
  expect(toolsURL('win32', 'x64')).toEndWith('/commandlinetools-win_latest.zip');
  expect(toolsURL('darwin', 'arm64')).toEndWith('/commandlinetools-mac_arm64_latest.zip');
  expect(toolsURL('darwin', 'x64')).toEndWith('/commandlinetools-mac_x86_64_latest.zip');
  expect(toolsURL('linux', 'x64')).toEndWith('/commandlinetools-linux_latest.zip');
});
