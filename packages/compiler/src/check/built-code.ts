/** Says whose code a place in a built file is: a module of the app, by its path, or a package, by its name. */
import { isAbsolute, relative, resolve } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { decodeMappings } from '../core/emit/source-map';
import { nearestPackage } from '../project/report';
import type { ScriptTime, UsedCode } from './visit';

/** A file the build wrote, and its source map. */
export interface BuiltFile {
  /** Its path in the browser's output: `assets/index-4f2a.js`. */
  readonly file: string;
  /** The folder its map's sources are relative to. */
  readonly folder: string;
  /** The source map, as JSON. */
  readonly map: string;
}

export interface Owner {
  /** `src/App.auwla`, or `@auwla/runtime`. */
  readonly name: string;
  readonly isApp: boolean;
}

export interface OwnerShare extends Owner {
  /** Of its code that came, what did not run. In bytes as they were sent, compressed. */
  readonly unused: number;
  readonly sent: number;
}

export interface OwnerTime extends Owner {
  readonly ms: number;
}

const NOBODY: Owner = { name: '(the build tool)', isApp: false };

interface Mapped {
  /** Per line of the built file: each mapped column, and whose code starts there. */
  readonly lines: readonly (readonly { readonly column: number; readonly owner: Owner }[])[];
}

export class BuiltCode {
  private readonly files = new Map<string, BuiltFile>();
  private readonly mapped = new Map<string, Mapped>();
  /** By the path of a module, and by the owner's name. */
  private readonly owners = new Map<string, Owner>();
  private readonly named = new Map<string, Owner>();

  constructor(private readonly root: string, files: readonly BuiltFile[]) {
    for (const file of files) this.files.set(file.file, file);
  }

  private ownerOf(path: string): Owner {
    let owner = this.owners.get(path);
    if (owner === undefined) {
      const inApp = relative(this.root, path).replaceAll('\\', '/');
      const isApp = !inApp.startsWith('..') && !isAbsolute(inApp) && !inApp.includes('node_modules/');
      const name = isApp ? inApp : nearestPackage(path);
      // All files of one package are one owner.
      owner = this.named.get(name) ?? { name, isApp };
      this.named.set(name, owner);
      this.owners.set(path, owner);
    }
    return owner;
  }

  private mapOf(file: string): Mapped | null {
    const known = this.mapped.get(file);
    if (known !== undefined) return known;
    const built = this.files.get(file);
    if (built === undefined) return null;

    const map = JSON.parse(built.map) as { mappings: string; sources: (string | null)[]; sourceRoot?: string };
    const owners = map.sources.map((source) => {
      // A module the bundler made itself has no file.
      if (source === null || source.startsWith('\0')) return NOBODY;
      return this.ownerOf(resolve(built.folder, map.sourceRoot ?? '', source));
    });
    const lines = decodeMappings(map.mappings).map((segments) => segments.map((segment) => ({
      column: segment[0]!,
      owner: segment.length < 4 ? NOBODY : owners[segment[1]!] ?? NOBODY,
    })));
    const mapped = { lines };
    this.mapped.set(file, mapped);
    return mapped;
  }

  /** The program's time by owner, the longest first. */
  timeByOwner(work: readonly ScriptTime[]): OwnerTime[] {
    const times = new Map<Owner, number>();

    for (const { file, line, column, ms } of work) {
      const segments = this.mapOf(file)?.lines[line] ?? [];
      const at = segments.findLastIndex((segment) => segment.column <= column);
      const owner = segments[at]?.owner ?? NOBODY;
      times.set(owner, (times.get(owner) ?? 0) + ms);
    }

    return [...times].map(([owner, ms]) => ({ ...owner, ms })).sort((one, other) => other.ms - one.ms);
  }

  /** What was sent, and what of it did not run, by owner, the most unused first. */
  unusedByOwner(files: readonly UsedCode[]): OwnerShare[] {
    const shares = new Map<Owner, { sent: number; unused: number }>();

    for (const { file, code, used } of files) {
      if (code.length === 0) continue;
      const compressed = brotliCompressSync(code, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length / code.length;
      const add = (owner: Owner, from: number, to: number) => {
        if (from >= to) return;
        const share = shares.get(owner) ?? { sent: 0, unused: 0 };
        let idle = 0;
        for (let index = from; index < to; index++) idle += 1 - used[index]!;
        share.sent += (to - from) * compressed;
        share.unused += idle * compressed;
        shares.set(owner, share);
      };

      const lines = this.mapOf(file)?.lines;
      if (lines === undefined) {
        add({ name: file, isApp: false }, 0, code.length);
        continue;
      }

      let start = 0;
      code.split('\n').forEach((text, line) => {
        const segments = lines[line] ?? [];
        add(NOBODY, start, start + (segments[0]?.column ?? text.length));
        segments.forEach(({ column, owner }, index) => {
          add(owner, start + column, start + (segments[index + 1]?.column ?? text.length));
        });
        start += text.length + 1;
      });
    }

    return [...shares].map(([owner, share]) => ({ ...owner, ...share })).sort((one, other) => other.unused - one.unused);
  }
}
