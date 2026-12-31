/**
 * Says when a library's object is made again and again, in a dev server's browser build only (`wiki/compiler/stale.md`, "Made
 * again and again").
 *
 *     const paint = new Material({ opacity: level });     // `level` changes in every frame
 *
 * That is right, as `paint` is made from `level`. But each new one starts from nothing and takes time to make, and what else was
 * done to the one before is gone. Nothing fails: the page is only slow, or a map jumps back to where it began. A library's object
 * is mostly meant to be made once and changed.
 */
import { getActiveApplicationRuntime, onCommitFinished, onEntityDispose, type Entity } from './kernel';
import { untracked } from './computation';
import { splitComponent } from './stale';

/** One name of a component that holds an object of a library, as the compiler registers it. */
export interface MadeObject {
  readonly name: string;
  /** The names that it is made from. */
  readonly inputs: readonly string[];
  readonly read: () => unknown;
}

interface Watched {
  readonly component: string;
  readonly made: MadeObject;
  last: unknown;
  /** How often it was made again since `since`. */
  times: number;
  since: number;
}

/** A person who types or drags a slider makes a few. A loop makes this many in no time. */
const MANY = 20;
const WITHIN_MS = 2000;

const STORE = 'aw:made-objects';

function existingStore(): Map<string, Watched[]> | undefined {
  return getActiveApplicationRuntime().state.extensions.get(STORE) as Map<string, Watched[]> | undefined;
}

export function watchMade(entity: Entity, component: string, objects: readonly MadeObject[]): void {
  const { extensions } = getActiveApplicationRuntime().state;
  const store = existingStore() ?? new Map<string, Watched[]>();
  extensions.set(STORE, store);
  store.set(entity.id, objects.map((made) => ({ component, made, last: untracked(made.read), times: 0, since: 0 })));
}

onEntityDispose((id) => {
  existingStore()?.delete(id);
});

onCommitFinished(() => {
  for (const [id, all] of existingStore() ?? []) {
    for (const watched of all) {
      if (isMadeTooOften(watched)) {
        // Once is enough for one name.
        existingStore()!.set(id, existingStore()!.get(id)!.filter((other) => other !== watched));
        report(watched);
      }
    }
  }
});

function isMadeTooOften(watched: Watched): boolean {
  const now = untracked(watched.made.read);
  if (now === watched.last) return false;
  watched.last = now;

  const time = Date.now();
  if (time - watched.since > WITHIN_MS) {
    watched.since = time;
    watched.times = 0;
  }
  watched.times++;
  return watched.times >= MANY;
}

function report({ component, made }: Watched): void {
  const [file, name] = splitComponent(component);
  const inputs = made.inputs.map((input) => `\`${input}\``).join(' or ');
  const lines = [
    `auwla: warning: \`${made.name}\` in ${name} was made again ${MANY} times within ${WITHIN_MS / 1000} seconds (${file})`,
    '',
    `Why: It is made from ${inputs}, which changed each time. Making it takes time, and each new one starts from nothing: `
      + 'what was done to the one before is gone.',
    'Fix: Make the object once, and change it.',
    '  Not like this: const paint = new Material({ opacity: level });',
    '  Like this:     const paint = new Material();',
    '                 $effect(() => { paint.opacity = level; });',
    '',
    '[AW-W010] docs-next/reference/errors.md#aw-w010',
  ];
  try {
    console.warn(lines.join('\n'));
  } catch {
    // A broken console must never affect the application.
  }
}
