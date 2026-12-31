/**
 * Builds the benchmark's app for Android, with the native target of a checkout, and gives the APK:
 *
 *     bun bench/native/build.ts [--universal <another checkout's packages/universal>]
 *
 * With `--universal`, the same app on another version of the native layer, to compare the two.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { drawPictures } from './pictures.ts';

export const APP = join(import.meta.dirname, 'app');
export const PACKAGE = 'dev.auwla.app.nativebench';
export const PORT = 3056;

/** The Android SDK, where the tools that Android Studio or `auwla android` installs put it. */
export function androidSdk(): string {
  const folder = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
    ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA!, 'Android', 'Sdk') : join(process.env.HOME!, process.platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk'));
  return folder;
}

export async function buildApp(universal = join(import.meta.dirname, '..', '..', 'packages', 'universal')): Promise<string> {
  drawPictures(APP);
  const from = <T>(file: string): Promise<T> => import(pathToFileURL(join(resolve(universal), 'src', file)).href) as Promise<T>;
  const { buildNative } = await from<typeof import('../../packages/universal/src/build/native-build.ts')>('build/native-build.ts');
  const { nativeSettings } = await from<typeof import('../../packages/universal/src/build/native-config.ts')>('build/native-config.ts');
  const { writeProject } = await from<typeof import('../../packages/universal/src/android/android.ts')>('android/android.ts');
  const { findJava, javaEnvironment } = await from<typeof import('../../packages/universal/src/android/java.ts')>('android/java.ts');

  const web = spawnSync(process.execPath, [join(import.meta.dirname, '..', '..', 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'], { cwd: APP, stdio: 'inherit' });
  if (web.status !== 0) {
    throw new Error('The web build of the app failed.');
  }

  const settings = nativeSettings(APP, { id: PACKAGE, name: 'Native bench', background: '#f8f5ef' }, undefined);
  const built = await buildNative({
    root: APP, clientEntry: 'main.ts', serverURL: `http://localhost:${PORT}`, server: { entry: 'server.ts', folder: 'server' },
    plugins: [], outDir: join('dist', 'native-android'), fontsGo: 'apart',
  });
  const project = writeProject({
    root: APP, settings, bundle: built.bundle, sdk: androidSdk(), apis: built.apis, permissions: built.permissions, plugins: [], elements: built.elements, fonts: built.fonts,
  });
  const java = findJava();
  const gradle = spawnSync(java.command, ['-classpath', join(project, 'gradle/wrapper/gradle-wrapper.jar'), 'org.gradle.wrapper.GradleWrapperMain', '--quiet', 'assembleDebug'], {
    cwd: project, stdio: 'inherit', env: { ...process.env, ...javaEnvironment(java) },
  });
  if (gradle.status !== 0) {
    throw new Error('The Android build failed; Gradle says why above.');
  }
  const apk = join(APP, 'dist', 'native-bench.apk');
  mkdirSync(join(APP, 'dist'), { recursive: true });
  copyFileSync(join(project, 'app/build/outputs/apk/debug/app-debug.apk'), apk);
  return apk;
}

if (import.meta.main) {
  const at = process.argv.indexOf('--universal');
  console.log(await buildApp(at === -1 ? undefined : process.argv[at + 1]));
  process.exit(0);
}
