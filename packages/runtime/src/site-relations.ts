/** Relate recorded reads to listeners using only the compiler's development notes. */
import type { SiteNote, SiteRead } from './site-notes';

interface SiteRelations {
  readonly sources: readonly string[];
  readonly listeners: readonly { note: SiteNote; writes: readonly string[] }[];
}

function bindingName(path: string): string {
  return path.split('.')[0]!;
}

export function siteRelations(selected: readonly SiteNote[], readPage: () => readonly SiteNote[]): SiteRelations {
  const wanted = new Set<string>();
  for (const note of selected) {
    if (note.kind !== 'event') {
      for (const read of note.reads) {
        wanted.add(bindingName(read.name));
      }
    }
  }

  if (wanted.size === 0) {
    return { listeners: [], sources: [] };
  }

  const page = readPage();
  const kinds = new Map<string, SiteRead>();
  for (const note of page) {
    for (const read of note.reads) {
      if (read.kind !== '') {
        kinds.set(bindingName(read.name), read);
      }
    }
  }

  // A Set iterator visits names added as it runs and never visits a name twice.
  const sources = new Set<string>();
  for (const name of wanted) {
    const read = kinds.get(name);
    if (read === undefined) {
      continue;
    }
    if (read.kind === 'source' && read.from[0] !== undefined && read.from[0] !== '$forms') {
      sources.add(read.from[0]);
    }
    for (const dependency of read.from) {
      wanted.add(bindingName(dependency));
    }
  }

  const listeners: { note: SiteNote; writes: readonly string[] }[] = [];
  for (const note of page) {
    if (note.kind !== 'event') {
      continue;
    }

    const writes = note.writes.filter((name) => wanted.has(name));
    if (writes.length > 0 || (sources.size > 0 && note.calls.length > 0)) {
      listeners.push({ note, writes });
    }
  }

  return { sources: [...sources], listeners };
}
