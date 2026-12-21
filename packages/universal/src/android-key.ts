/**
 * The key a released Android app is signed with. Android takes an update only when it is signed
 * with the same key as the app it replaces, so the key is made once and kept.
 *
 * `auwla android --create-key` makes it with Java's own `keytool`, into the person's home folder:
 *
 *     ~/.auwla/keys/com.yourcompany.myapp.jks          the key
 *     ~/.auwla/keys/com.yourcompany.myapp.password     its password, made at random
 *
 * It stays out of the project, so it is never committed or sent along with the app's code. A build
 * machine that has no home folder of its own names the key in its environment instead:
 * `AUWLA_KEYSTORE`, `AUWLA_KEYSTORE_PASSWORD`, `AUWLA_KEY_ALIAS` and, when it differs from the
 * keystore's, `AUWLA_KEY_PASSWORD`.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Java } from './java.ts';
import { run } from './run-app.ts';

/** The key's name inside the keystore this makes. */
const ALIAS = 'release';

/** Long enough for any app's life: Google Play asks for a key that lasts past October 2033. */
const DAYS_VALID = 10_000;

/** A keystore, and what opens it. */
export interface SigningKey {
  readonly keystore: string;
  readonly password: string;
  readonly alias: string;
  readonly keyPassword: string;
}

/** Where this PC keeps its keys. */
const KEYS_FOLDER = join(homedir(), '.auwla', 'keys');

/** The key of the app called `id` in `folder`, and its password. */
function keyFiles(id: string, folder: string): { readonly keystore: string; readonly password: string } {
  return { keystore: join(folder, `${id}.jks`), password: join(folder, `${id}.password`) };
}

/** The app's key: the environment's when it names one, or this PC's own, in `folder`. */
export function findKey(id: string, folder = KEYS_FOLDER): SigningKey {
  const { AUWLA_KEYSTORE, AUWLA_KEYSTORE_PASSWORD, AUWLA_KEY_ALIAS, AUWLA_KEY_PASSWORD } = process.env;
  if (AUWLA_KEYSTORE) {
    if (!AUWLA_KEYSTORE_PASSWORD || !AUWLA_KEY_ALIAS) {
      throw new Error('auwla: AUWLA_KEYSTORE names a signing key, so AUWLA_KEYSTORE_PASSWORD and AUWLA_KEY_ALIAS must be set too.');
    }
    if (!existsSync(AUWLA_KEYSTORE)) {
      throw new Error(`auwla: AUWLA_KEYSTORE names ${AUWLA_KEYSTORE}, and there is no such file.`);
    }
    return {
      keystore: AUWLA_KEYSTORE,
      password: AUWLA_KEYSTORE_PASSWORD,
      alias: AUWLA_KEY_ALIAS,
      keyPassword: AUWLA_KEY_PASSWORD || AUWLA_KEYSTORE_PASSWORD,
    };
  }

  const files = keyFiles(id, folder);
  if (!existsSync(files.keystore) || !existsSync(files.password)) {
    throw new Error([
      `auwla: there is no key on this PC to sign ${id} with.`,
      'For a first release, make one: auwla android --create-key',
      `If the app was released before, use the same key: copy its two files into ${folder}.`,
    ].join('\n'));
  }
  const password = readFileSync(files.password, 'utf8').trim();
  return { keystore: files.keystore, password, alias: ALIAS, keyPassword: password };
}

/** `auwla android --create-key`: make the app's key. One that exists already is never replaced. */
export async function createKey(java: Java, id: string, name: string, folder = KEYS_FOLDER): Promise<void> {
  const files = keyFiles(id, folder);
  if (existsSync(files.keystore)) {
    throw new Error(`auwla: ${id} already has a key: ${files.keystore}. An app keeps one key for good, so this leaves it alone.`);
  }

  // Readable by this person only, where the system has such permissions.
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const password = randomBytes(24).toString('base64url');
  writeFileSync(files.password, `${password}\n`, { mode: 0o600 });

  const keytool = java.home === undefined
    ? 'keytool'
    : join(java.home, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool');
  const code = await run(keytool, [
    '-genkeypair',
    '-keystore', files.keystore,
    '-alias', ALIAS,
    '-keyalg', 'RSA',
    '-keysize', '4096',
    '-validity', String(DAYS_VALID),
    // Who the key belongs to. Android shows it to no one; the app's name says enough.
    '-dname', `CN=${distinguishedName(name)}`,
    // By name, so the password itself is not in the list of running programs.
    '-storepass:env', 'AUWLA_NEW_PASSWORD',
    '-keypass:env', 'AUWLA_NEW_PASSWORD',
  ], folder, { env: { ...process.env, AUWLA_NEW_PASSWORD: password } });
  if (code !== 0) {
    rmSync(files.password, { force: true });
    throw new Error('auwla: the key was not made; keytool says why above.');
  }

  console.log([
    '',
    `The key ${id} is signed with: ${files.keystore}`,
    `Its password:                 ${files.password}`,
    '',
    'Copy both files somewhere safe now, such as a password manager. Every update of the app needs',
    'this key. Never commit them or send them to anyone.',
  ].join('\n'));
}

/** A name with what means something in a certificate's name escaped. */
function distinguishedName(name: string): string {
  return name.replace(/[\\,+"<>;=#]/g, (character) => `\\${character}`);
}

/** The key as the Gradle build reads it (`android/app/build.gradle.kts`). */
export function keyEnvironment(key: SigningKey): Record<string, string> {
  return {
    AUWLA_KEYSTORE: key.keystore,
    AUWLA_KEYSTORE_PASSWORD: key.password,
    AUWLA_KEY_ALIAS: key.alias,
    AUWLA_KEY_PASSWORD: key.keyPassword,
  };
}
