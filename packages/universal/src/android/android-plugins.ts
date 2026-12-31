/**
 * An app's plugins (`src/build/native-plugins.ts`) in its Android project, each a Gradle module of its own that this writes:
 *
 *     auwla-plugin/     what a plugin's class builds on: `Plugin`, `FromPage`, `Answer` (`apis/plugins/android/plugin/`)
 *     plugin-torch/     the plugin's `android/` folder
 *
 * So Android merges each one's manifest and keeps its resources apart, and one that is written in Kotlin builds as well. A
 * plugin brings no Gradle file, which is a program: the Android libraries it uses are in its `libraries.txt`, a line for each.
 *
 * And the check of the permissions that the app ends up with (`checkPermissions`), which any library may bring.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { NeededPermission } from '../build/native-apis.ts';
import { hasPlatform, mainFile, platformFiles, type NativePlugin } from '../build/native-plugins.ts';
import { APIS_FOLDER } from '../package-folders.ts';

/** The files of a plugin's `android/` that are no code and no resources. */
const MANIFEST = 'AndroidManifest.xml';
const LIBRARIES = 'libraries.txt';

/** A library's address: `com.google.mlkit:barcode-scanning:17.3.0`. */
const LIBRARY = /^[\w.-]+:[\w.-]+:[\w.+-]+$/;

/** The Kotlin that builds plugins written in it. It works with the Android Gradle plugin of the project (`android/build.gradle.kts`). */
const KOTLIN_VERSION = '2.2.0';

/** The Java package of a plugin's code: `plugins.card_reader`. */
function packageOf({ name }: NativePlugin): string {
  return `plugins.${name.replaceAll('-', '_')}`;
}

/** Those of `plugins` that do something on Android. */
export function onAndroid(plugins: readonly NativePlugin[]): NativePlugin[] {
  return plugins.filter((plugin) => hasPlatform(plugin, 'android'));
}

/** Write the modules of `plugins` into the project, and the class that names them. Gives the lines that make the app use them. */
export function writePlugins(project: string, plugins: readonly NativePlugin[]): string {
  // One that the app no longer uses would only take time.
  for (const entry of existsSync(project) ? readdirSync(project) : []) {
    if (entry === 'auwla-plugin' || entry.startsWith('plugin-')) {
      // What Gradle built of a module stays, so that only what changed is built again.
      const keeps = entry === 'auwla-plugin' ? plugins.length > 0 : plugins.some(({ name }) => entry === `plugin-${name}`);
      rmSync(join(project, entry, ...(keeps ? ['src'] : [])), { recursive: true, force: true });
    }
  }
  if (plugins.length === 0) {
    return '';
  }

  const base = join(project, 'auwla-plugin');
  const java = join(base, 'src', 'main', 'java', 'dev', 'auwla', 'plugin');
  mkdirSync(java, { recursive: true });
  cpSync(join(APIS_FOLDER, 'plugins', 'android', 'plugin'), java, { recursive: true });
  writeFileSync(join(base, 'build.gradle.kts'), moduleGradle('dev.auwla.plugin', {}));

  plugins.forEach((plugin) => writeModule(project, plugin));

  const settings = join(project, 'settings.gradle.kts');
  writeFileSync(settings, `${readFileSync(settings, 'utf8').trimEnd()}\n${['auwla-plugin', ...plugins.map(moduleOf)].map((name) => `include(":${name}")\n`).join('')}`);
  if (plugins.some(isKotlin)) {
    const root = join(project, 'build.gradle.kts');
    // Given as a function, so that a `$` in what goes in is only a `$`.
    writeFileSync(root, readFileSync(root, 'utf8').replace(/^plugins \{\r?\n/m, () => `plugins {\n    id("org.jetbrains.kotlin.android") version "${KOTLIN_VERSION}" apply false\n`));
  }

  writeFileSync(join(project, 'app', 'src', 'main', 'java', 'dev', 'auwla', 'host', 'AppPlugins.java'), [
    'package dev.auwla.host;',
    '',
    'import dev.auwla.plugin.Plugin;',
    '',
    'import java.util.LinkedHashMap;',
    'import java.util.Map;',
    '',
    '/** The plugins of this app, written by `auwla android`. */',
    'final class AppPlugins {',
    '',
    '    private AppPlugins() {}',
    '',
    '    static Map<String, Plugin> all() {',
    '        Map<String, Plugin> plugins = new LinkedHashMap<>();',
    ...plugins.map((plugin) => `        plugins.put("${plugin.name}", new ${packageOf(plugin)}.${plugin.className}());`),
    '        return plugins;',
    '    }',
    '}',
    '',
  ].join('\n'));
  writePushPlugins(join(project, 'app', 'src', 'main', 'java', 'dev', 'auwla', 'host', 'PushPlugins.java'), plugins.filter(takesPush));
  return['auwla-plugin', ...plugins.map(moduleOf)].map((name) => `    implementation(project(":${name}"))\n`).join('');
}

/** Name those of the app's plugins that may take a push message (`apis/push/android/PushPlugins.java`), which an app without push has no file for. */
function writePushPlugins(file: string, plugins: readonly NativePlugin[]): void {
  if (plugins.length === 0 || !existsSync(file)) {
    return;
  }
  writeFileSync(file, [
    'package dev.auwla.host;',
    '',
    'import android.content.Context;',
    '',
    'import dev.auwla.plugin.PushTaker;',
    '',
    'import org.json.JSONObject;',
    '',
    '/** The plugins of this app that may take a push message in place of its notification, written by `auwla android`. */',
    'final class PushPlugins {',
    '',
    '    private PushPlugins() {}',
    '',
    '    static boolean took(Context context, JSONObject message) {',
    '        return new PushTaker(context, message)',
    ...plugins.map((plugin) => `                .ask("${plugin.name}", ${packageOf(plugin)}.${plugin.className}::new)`),
    '                .took();',
    '    }',
    '}',
    '',
  ].join('\n'));
}

/** Whether `plugin` has an `onPush`. The others are not made only to say no to each message. */
function takesPush(plugin: NativePlugin): boolean {
  return platformFiles(plugin, 'android')
    .filter((path) => /\.(?:java|kt)$/.test(path))
    .some((path) => /\bonPush\s*\(/.test(withoutComments(readFileSync(join(plugin.folder, 'android', path), 'utf8'))));
}

function moduleOf({ name }: NativePlugin): string {
  return `plugin-${name}`;
}

function isKotlin(plugin: NativePlugin): boolean {
  return platformFiles(plugin, 'android').some((path) => path.endsWith('.kt'));
}

function writeModule(project: string, plugin: NativePlugin): void {
  const module = join(project, moduleOf(plugin));
  const main = join(module, 'src', 'main');
  const from = join(plugin.folder, 'android');
  const declared = `package ${packageOf(plugin)}`;
  const file = mainFile(plugin, 'android');
  if (!new RegExp(`^\\s*${declared.replace('.', '\\.')}\\s*;?\\s*$`, 'm').test(readFileSync(file, 'utf8'))) {
    throw new Error(`auwla: ${plugin.from}/android/${file.replace(/^.*[\\/]/, '')} must begin with \`${declared}${file.endsWith('.java') ? ';' : ''}\`: the app finds the class there.`);
  }

  for (const path of platformFiles(plugin, 'android')) {
    const to = /\.(?:java|kt)$/.test(path)
      ? join(main, 'java', ...packageOf(plugin).split('.'), path)
      : join(main, path);
    if (path !== LIBRARIES) {
      if (/(?:^|\/)[^/]+\.gradle(?:\.kts)?$/.test(path)) {
        throw new Error(`auwla: the plugin "${plugin.name}" (${plugin.from}) has a Gradle file (${path}), which would run on your PC as the app is built. Name the Android libraries it uses in \`android/${LIBRARIES}\`, one on each line.`);
      }
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(from, path), to);
    }
  }
  writeFileSync(join(module, 'build.gradle.kts'), moduleGradle(packageOf(plugin), {
    isKotlin: isKotlin(plugin),
    needs: ['project(":auwla-plugin")', ...librariesOf(plugin).map((library) => `"${library}"`)],
  }));
}

/** The Android libraries a plugin uses. */
function librariesOf(plugin: NativePlugin): string[] {
  const file = join(plugin.folder, 'android', LIBRARIES);
  if (!existsSync(file)) {
    return [];
  }
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).map((line) => line.replace(/#.*/, '').trim()).filter((line) => line !== '');
  const wrong = lines.find((line) => !LIBRARY.test(line));
  if (wrong !== undefined) {
    throw new Error(`auwla: ${plugin.from}/android/${LIBRARIES}: "${wrong}" is no library's address. One is like "com.google.mlkit:barcode-scanning:17.3.0".`);
  }
  return lines;
}

function moduleGradle(namespace: string, { isKotlin = false, needs = [] }: { readonly isKotlin?: boolean; readonly needs?: readonly string[] }): string {
  return `// Written by \`auwla android\` (\`src/android/android-plugins.ts\`).
plugins {
    id("com.android.library")
${isKotlin ? '    id("org.jetbrains.kotlin.android")\n' : ''}}

android {
    namespace = "${namespace}"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        minSdk = 27
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
${isKotlin ? '\nkotlin {\n    compilerOptions {\n        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)\n    }\n}\n' : ''}
dependencies {
    implementation("androidx.annotation:annotation:1.1.0")
${needs.map((need) => `    implementation(${need})\n`).join('')}}
`;
}

// ---- Permissions -------------------------------------------------------------------------

/**
 * The permissions of Android's own that it gives an app without asking anyone
 * (https://developer.android.com/reference/android/Manifest.permission, protection level "normal"). Any other of its own needs the
 * developer's word: people are asked for it, or a store wants to know why.
 */
const GIVEN_WITHOUT_ASKING = new Set(`
  ACCESS_LOCATION_EXTRA_COMMANDS ACCESS_NETWORK_STATE ACCESS_NOTIFICATION_POLICY ACCESS_WIFI_STATE BLUETOOTH BLUETOOTH_ADMIN BROADCAST_STICKY
  CHANGE_NETWORK_STATE CHANGE_WIFI_MULTICAST_STATE CHANGE_WIFI_STATE DETECT_SCREEN_CAPTURE DETECT_SCREEN_RECORDING DISABLE_KEYGUARD EXPAND_STATUS_BAR
  FOREGROUND_SERVICE FOREGROUND_SERVICE_CAMERA FOREGROUND_SERVICE_CONNECTED_DEVICE FOREGROUND_SERVICE_DATA_SYNC FOREGROUND_SERVICE_HEALTH
  FOREGROUND_SERVICE_LOCATION FOREGROUND_SERVICE_MEDIA_PLAYBACK FOREGROUND_SERVICE_MEDIA_PROCESSING FOREGROUND_SERVICE_MEDIA_PROJECTION
  FOREGROUND_SERVICE_MICROPHONE FOREGROUND_SERVICE_PHONE_CALL FOREGROUND_SERVICE_REMOTE_MESSAGING FOREGROUND_SERVICE_SPECIAL_USE GET_PACKAGE_SIZE
  HIDE_OVERLAY_WINDOWS HIGH_SAMPLING_RATE_SENSORS INSTALL_SHORTCUT INTERNET KILL_BACKGROUND_PROCESSES MODIFY_AUDIO_SETTINGS NFC
  NFC_PREFERRED_PAYMENT_INFO NFC_TRANSACTION_EVENT READ_BASIC_PHONE_STATE READ_SYNC_SETTINGS READ_SYNC_STATS RECEIVE_BOOT_COMPLETED
  REORDER_TASKS REQUEST_COMPANION_RUN_IN_BACKGROUND REQUEST_COMPANION_USE_DATA_IN_BACKGROUND REQUEST_PASSWORD_COMPLEXITY RUN_USER_INITIATED_JOBS SET_ALARM
  SET_WALLPAPER SET_WALLPAPER_HINTS TRANSMIT_IR UNINSTALL_SHORTCUT UPDATE_PACKAGES_WITHOUT_USER_ACTION USE_BIOMETRIC USE_FINGERPRINT VIBRATE WAKE_LOCK
  WRITE_SYNC_SETTINGS
`.trim().split(/\s+/));

/** Android's own permissions that `manifest` asks for, without `android.permission.`. */
export function permissionsIn(manifest: string): string[] {
  const written = manifest.replace(/<!--[^]*?-->/g, '');
  return [...new Set(Array.from(written.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*\bandroid:name\s*=\s*"android\.permission\.(\w+)"[^>]*>/g))
    // One that a manifest takes away again.
    .filter(([tag]) => !/tools:node\s*=\s*"remove"/.test(tag))
    .map(([, name]) => name!))];
}

/**
 * Android's own permissions that Java or Kotlin names: `Manifest.permission.READ_CONTACTS`, `"android.permission.NFC"`. One in a
 * comment does not count.
 */
export function permissionsInCode(code: string): string[] {
  return [...new Set(Array.from(withoutComments(code).matchAll(/\b(?:Manifest|android)\.permission\.([A-Z][A-Z0-9_]*)\b/g), ([, name]) => name!))];
}

/** Java or Kotlin without its comments. A text is matched first, so that the `//` of an address begins none. */
function withoutComments(code: string): string {
  return code.replace(/("(?:[^"\\\n]|\\.)*")|\/\*[^]*?\*\/|\/\/.*/g, (_all, text: string | undefined) => text ?? ' ');
}

/** The permissions a plugin needs: those its code names, and those of a manifest it may have. A developer writes none down twice. */
function permissionsOf(plugin: NativePlugin): string[] {
  const read = (path: string) => readFileSync(join(plugin.folder, 'android', path), 'utf8');
  const files = platformFiles(plugin, 'android');
  return [...new Set([
    ...files.filter((path) => /\.(?:java|kt)$/.test(path)).flatMap((path) => permissionsInCode(read(path))),
    ...files.filter((path) => path === MANIFEST).flatMap((path) => permissionsIn(read(path))),
  ])];
}

/** What each plugin needs, to say as the app is built, and to put in the app. */
export function pluginPermissions(plugins: readonly NativePlugin[]): NeededPermission[] {
  return plugins.flatMap((plugin) => permissionsOf(plugin).map((name) => ({
    name,
    usedBy: `the plugin ${plugin.name}`,
    asks: !GIVEN_WITHOUT_ASKING.has(name),
    files: [plugin.from],
  })));
}

/**
 * Stop where a plugin needs a permission the developer has not allowed. `own` are those Auwla's APIs need, which the app has
 * already. Before the build, which takes a while.
 */
export function checkPluginPermissions(plugins: readonly NativePlugin[], own: readonly string[], allowed: readonly string[]): void {
  for (const plugin of plugins) {
    const missing = notAllowed(permissionsOf(plugin), [...own, ...allowed]);
    if (missing.length > 0) {
      throw new Error(refusal(`the plugin \`${plugin.name}\` (${plugin.from})`, missing, allowed));
    }
  }
}

/**
 * Stop where the finished app has a permission the developer has not allowed. `own` are those Auwla's APIs need. A library
 * may bring one too, so this reads the manifest that Android made of all of them.
 */
export function checkPermissions(project: string, isRelease: boolean, own: readonly string[], allowed: readonly string[]): void {
  const folder = join(project, 'app', 'build', 'intermediates', 'merged_manifest', isRelease ? 'release' : 'debug');
  const files = existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith(MANIFEST)) : [];
  if (files.length === 0) {
    throw new Error(`auwla: Android left no finished manifest in ${folder}, so the app's permissions can't be checked.`);
  }
  const missing = notAllowed(files.flatMap((path) => permissionsIn(readFileSync(join(folder, path), 'utf8'))), [...own, ...allowed]);
  if (missing.length > 0) {
    throw new Error(refusal('a library that a plugin uses', missing, allowed));
  }
}

function notAllowed(permissions: readonly string[], allowed: readonly string[]): string[] {
  return [...new Set(permissions)].filter((name) => !GIVEN_WITHOUT_ASKING.has(name) && !allowed.includes(name));
}

function refusal(who: string, missing: readonly string[], allowed: readonly string[]): string {
  return `auwla: ${who} needs ${missing.join(' and ')}, which people are asked for, or a store asks about.\n`
    + `Fix: If your app should have ${missing.length === 1 ? 'it' : 'them'}, add this to native.config.ts: android: { permissions: [${[...allowed, ...missing].map((name) => `'${name}'`).join(', ')}] }`;
}
