/**
 * Finding a Java the Android build runs on. A PC often has a newer one first, so this looks past
 * it: at `JAVA_HOME`, then the `java` on the PATH, then the folders JDKs are usually installed in.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The Java versions the project's Gradle runs on (`gradle-wrapper.properties`). */
const OLDEST_JAVA = 17;
const NEWEST_JAVA = 24;

/** A Java to run the build with. */
export interface Java {
  /** The `java` command. */
  readonly command: string;
  /** Its JDK's folder, or undefined for the `java` on the PATH, which finds its own. */
  readonly home: string | undefined;
}

/** The first Java found whose version the build runs on. */
export function findJava(): Java {
  /** The versions found that will not do, to say so. */
  const others: string[] = [];

  for (const java of candidates()) {
    const version = versionOf(java.command);
    if (version === undefined) {
      continue;
    }
    if (version >= OLDEST_JAVA && version <= NEWEST_JAVA) {
      return java;
    }
    others.push(`Java ${version} (${java.command})`);
  }

  throw new Error([
    `auwla: building an Android app needs a JDK, version ${OLDEST_JAVA} to ${NEWEST_JAVA}, and there is ${others.length === 0 ? 'none' : `only ${others.join(' and ')}`}.`,
    'Install one, such as https://adoptium.net (its .zip needs no administrator rights). If it is not found then, set JAVA_HOME to its folder.',
  ].join('\n'));
}

/** Every Java this PC may have, in the order to try them. */
function* candidates(): Generator<Java> {
  if (process.env.JAVA_HOME) {
    yield inHome(process.env.JAVA_HOME);
  }
  yield { command: 'java', home: undefined };
  for (const home of installedHomes()) {
    yield inHome(home);
  }
}

function inHome(home: string): Java {
  return { command: join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'), home };
}

/** The JDK folders in the places they are installed to on this system. */
function installedHomes(): string[] {
  switch (process.platform) {
    case 'win32': {
      const programs = process.env.ProgramFiles ?? 'C:\\Program Files';
      return [
        // Scoop keeps each app's version in use at `current`.
        ...foldersIn(join(homedir(), 'scoop', 'apps'), 'current').filter((home) => /jdk|jre/i.test(home)),
        ...foldersIn(join(homedir(), '.jdks')),
        ...['Eclipse Adoptium', 'Java', 'Microsoft', 'Zulu', 'Amazon Corretto'].flatMap((maker) => foldersIn(join(programs, maker))),
      ];
    }
    case 'darwin':
      return foldersIn('/Library/Java/JavaVirtualMachines', 'Contents', 'Home');
    default:
      return foldersIn('/usr/lib/jvm');
  }
}

/** Each folder in `parent`, or the one at `inside` it. */
function foldersIn(parent: string, ...inside: string[]): string[] {
  return existsSync(parent) ? readdirSync(parent).map((name) => join(parent, name, ...inside)) : [];
}

/** The main version of the Java at `command`, or undefined when there is none. */
function versionOf(command: string): number | undefined {
  // Java prints its version on its error output.
  const result = spawnSync(command, ['-version'], { encoding: 'utf8', windowsHide: true });
  return result.error === undefined ? javaVersion(result.stderr) : undefined;
}

/** The main version in what `java -version` prints: 21 for `openjdk version "21.0.5"`. */
export function javaVersion(output: string): number | undefined {
  const match = /version "(\d+)(?:\.(\d+))?/.exec(output);
  if (match === null) {
    return undefined;
  }
  // Java 8 and older call themselves 1.8.
  return Number(match[1] === '1' && match[2] !== undefined ? match[2] : match[1]);
}

/** Its command for keys, `keytool`. */
export function keytoolOf({ home }: Java): string {
  return home === undefined ? 'keytool' : join(home, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool');
}

/** The environment for a program that runs on `java`, such as Google's `sdkmanager`. */
export function javaEnvironment({ home }: Java): NodeJS.ProcessEnv {
  return home === undefined ? process.env : { ...process.env, JAVA_HOME: home };
}
