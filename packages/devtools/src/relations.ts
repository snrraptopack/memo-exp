/**
 * Which listeners of the page change what a part shows (`wiki/devtools.md`), from the compiler's notes alone.
 *
 * A note names what it reads (`query`), and two components may both have a `query`. So a name is followed from the
 * component that reads it: to the nearest one, from there outwards, that holds a variable of that name. What is nobody's
 * variable (the item of a list, a parameter, a prop under another name) is the same when one component is in the other.
 */
import type { SiteNote, StateNote } from '@auwla/runtime/hot';
import { settings } from './settings';

export interface Relations {
  /** The functions whose answers the part shows: `getNotes`. */
  readonly sources: readonly string[];
  /** The listeners, each with the names it writes that the part shows, or shows something made from. */
  readonly listeners: readonly { readonly note: SiteNote; readonly writes: readonly string[] }[];
}

const NOTHING: Relations = { sources: [], listeners: [] };

/** A variable, as one component knows it. */
interface Variable {
  readonly name: string;
  /** The component that holds it, and what its note says; null for a name that nobody holds. */
  readonly owner: string | null;
  readonly note: StateNote | null;
  /** The ids of the component that reads it and of those around it, the innermost first. */
  readonly around: readonly string[];
}

/** Finds the components around a node, and the variables they hold, once for each. */
class Scopes {
  private readonly known = new Map<string, readonly string[]>();

  around(node: Node): readonly string[] {
    const { inspector } = settings;
    const component = inspector.componentAt(node);
    if (component === null) return [];

    let ids = this.known.get(component.id);
    if (ids === undefined) {
      const found = [component.id];
      for (let parent = component.parent; parent !== null;) {
        found.push(parent);
        parent = inspector.inspectComponent(parent)?.parent ?? null;
      }
      ids = found;
      this.known.set(component.id, ids);
    }
    return ids;
  }

  variable(name: string, around: readonly string[]): Variable {
    for (const id of around) {
      const note = settings.inspector.statesOf(id).find((held) => held.name === name);
      if (note !== undefined) return { name, owner: id, note, around };
    }
    return { name, owner: null, note: null, around };
  }
}

function isSame(left: Variable, right: Variable): boolean {
  if (left.owner !== null || right.owner !== null) return left.owner === right.owner;
  const [here, there] = [left.around[0], right.around[0]];
  return here === there || (there !== undefined && left.around.includes(there)) || (here !== undefined && right.around.includes(here));
}

function bindingName(path: string): string {
  return path.split('.')[0]!;
}

/** `readPage` reads every note of the page: it is asked only when the part shows something that can change. */
export function relationsOf(shown: readonly SiteNote[], readPage: () => readonly SiteNote[]): Relations {
  const scopes = new Scopes();
  const wanted = new Map<string, Variable[]>();
  const queue: Variable[] = [];
  const sources = new Set<string>();

  const want = (name: string, around: readonly string[]): Variable => {
    const variable = scopes.variable(name, around);
    const same = wanted.get(name) ?? [];
    if (!same.some((other) => isSame(other, variable))) {
      same.push(variable);
      wanted.set(name, same);
      queue.push(variable);
    }
    return variable;
  };
  const follow = (kind: string, from: readonly string[], around: readonly string[]) => {
    const [first, ...others] = from;
    if (kind === 'source' && first !== undefined && first !== '$forms') sources.add(first);
    for (const name of kind === 'source' ? others : from) want(name, around);
  };

  for (const note of shown) {
    if (note.kind === 'event') continue;
    const around = scopes.around(note.node);
    for (const read of note.reads) {
      const variable = want(bindingName(read.name), around);
      // A variable's own note says what it is made from. Without one, the read does.
      if (variable.note === null) follow(read.kind, read.from, around);
    }
  }
  for (let variable = queue.pop(); variable !== undefined; variable = queue.pop()) {
    if (variable.note === null) continue;
    follow(variable.note.kind, variable.note.from, variable.around.slice(variable.around.indexOf(variable.owner!)));
  }
  if (wanted.size === 0) return NOTHING;

  const listeners: { note: SiteNote; writes: readonly string[] }[] = [];
  for (const note of readPage()) {
    if (note.kind !== 'event') continue;

    const maybe = note.writes.filter((name) => wanted.has(name));
    const around = maybe.length === 0 ? [] : scopes.around(note.node);
    const written = maybe.map((name) => scopes.variable(name, around))
      .filter((variable) => wanted.get(variable.name)!.some((other) => isSame(other, variable)));
    // The edit of an item is one of its list, which has a name everywhere.
    const held = written.filter(({ owner }) => owner !== null);
    const writes = (held.length > 0 ? held : written).map(({ name }) => name);
    if (writes.length > 0 || (sources.size > 0 && note.calls.length > 0)) listeners.push({ note, writes });
  }
  return { sources: [...sources], listeners };
}
