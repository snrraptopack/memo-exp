/** Dev-only ownership and replacement for compiler-emitted component roots. */
export { traceEvent, traceUpdate, traceWrite, traceBinding, traceDom, traceText } from './diagnostics';
import { markHandle } from './handles';
import {
  getActiveApplicationRuntime,
  getEntity,
  markDirtySubtree,
  onCommitFinished,
  onEntityDispose,
  onEntityRender,
  registerEntity,
  registeredIds,
  unregisterSubtree,
  type ApplicationRuntime,
  type EntityId,
} from './kernel';
import { rootNodes } from './jsx-dom';
import { inPlace } from './place-nodes';
import { forgetStates, listenWrites, notesOf, updateHostSiteNotes, type SiteNote } from './site-notes';
import { installComponentHooks, type ComponentMount } from './components';
import { mountStore } from './mount-core';

export type HotComponentFactory = (
  id: string,
  parent: string | null,
  props?: unknown[],
) => Node;

interface HotComponentRecord {
  factory: HotComponentFactory;
  id: EntityId;
  parent: EntityId | null;
  nodes: Node[];
  props: unknown[] | null;
}

export type HotComponentUpdate = readonly [
  previous: HotComponentFactory,
  next: HotComponentFactory | undefined,
  lightweight: boolean,
];

const recordsByFactory = new Map<
  HotComponentFactory,
  Set<HotComponentRecord>
>();
const recordsById = new Map<EntityId, HotComponentRecord>();
let disposeHookInstalled = false;

function forget(record: HotComponentRecord): void {
  recordsById.delete(record.id);
  const records = recordsByFactory.get(record.factory);
  records?.delete(record);
  if (records?.size === 0) recordsByFactory.delete(record.factory);
}

function renderNothing(): void {}

/**
 * Every saved record is forgotten when an entity with its id is disposed (`ensureDisposeHook`), so
 * each save makes sure one exists. A component with nothing to update registers none (compiler
 * `core/emit/dom.ts`, `inert`), and a replacement disposes the old one before mounting the new
 * definition, which may register none, or throw and leave the old record to be saved again. In
 * each case an entity that renders nothing takes its place, under the same parent, so a value
 * slot or the parent's teardown disposes it like any other. Without it the record keeps the
 * instance's nodes after it leaves (reviews 2026-12-04).
 */
function ensureDisposable(id: EntityId, parent: EntityId | null): void {
  if (getEntity(id) === undefined) registerEntity({ id, parent, render: renderNothing });
}

function remember(record: HotComponentRecord): void {
  ensureDisposable(record.id, record.parent);
  recordsById.set(record.id, record);
  const records = recordsByFactory.get(record.factory) ?? new Set();
  records.add(record);
  recordsByFactory.set(record.factory, records);
}

function ensureDisposeHook(): void {
  if (disposeHookInstalled) return;
  disposeHookInstalled = true;
  onEntityDispose((id) => {
    const record = recordsById.get(id);
    if (record !== undefined) forget(record);
    componentsById.delete(id);
    forgetStates(id);
    const states = statesById.get(id);
    if (states === undefined) return;
    leaving?.set(id, new Map([...states].map(([slot, read]) => [slot, read()])));
    statesById.delete(id);
  });
}

/*
 * State an edit keeps (`keepState`, `components.ts`). The instance being replaced, and those it
 * mounted, leave their values by id and slot; the new ones, mounted right after under the same
 * ids, start from them.
 */

/** What replaced instances held: each one's values, by the slot that names its state. */
type KeptState = ReadonlyMap<EntityId, ReadonlyMap<string, unknown>>;

/** How to read the state each mounted instance keeps, by its slot. */
const statesById = new Map<EntityId, Map<string, () => unknown>>();
/** Collects the values of the instances leaving, while a replacement disposes them. */
let leaving: Map<EntityId, ReadonlyMap<string, unknown>> | null = null;
/** What the instances mounting now start from, while a replacement mounts them. */
let entering: KeptState | null = null;

function startState(id: EntityId, slot: string, initial: unknown, read: () => unknown): unknown {
  ensureDisposeHook();
  let states = statesById.get(id);
  if (states === undefined) statesById.set(id, states = new Map());
  states.set(slot, read);
  const kept = entering?.get(id);
  return kept?.has(slot) === true ? kept.get(slot) : initial;
}

/** Disposes the instance `id` and all it mounted. Gives the state they held. */
function takeState(id: EntityId): KeptState {
  const taken = leaving = new Map();
  try {
    unregisterSubtree(id);
  } finally {
    leaving = null;
  }
  return taken;
}

function mountWith<T>(kept: KeptState | null, mount: () => T): T {
  entering = kept;
  try {
    return mount();
  } finally {
    entering = null;
  }
}

export function registerHotComponent(
  factory: HotComponentFactory,
  id: EntityId,
  parent: EntityId | null,
  nodes: Node[],
  props: unknown[] | null,
): void {
  ensureDisposeHook();
  const previous = recordsById.get(id);
  if (previous !== undefined) forget(previous);
  const record = { factory, id, parent, nodes, props };
  remember(record);
}

function replaceRecord(
  record: HotComponentRecord,
  next: HotComponentFactory,
): void {
  if (recordsById.get(record.id) !== record) return;
  const first = record.nodes.find((node) => node.parentNode !== null);
  const parent = first?.parentNode;
  const document = first?.ownerDocument;
  const anchor = document?.createComment('auwla-hmr');
  if (
    first !== undefined &&
    parent !== undefined &&
    parent !== null &&
    anchor !== undefined
  ) {
    parent.insertBefore(anchor, first);
  }

  unregisterSubtree(record.id);
  try {
    const root =
      record.props === null
        ? next(record.id, record.parent)
        : next(record.id, record.parent, record.props);
    const nextNodes = rootNodes(root);
    if (anchor?.parentNode !== null && anchor?.parentNode !== undefined) {
      const anchorParent = anchor.parentNode;
      for (const node of record.nodes) node.parentNode?.removeChild(node);
      for (const node of nextNodes) anchorParent.insertBefore(node, anchor);
      anchorParent.removeChild(anchor);
    }
  } catch (error) {
    // A factory can register its replacement before a later expression
    // throws. Tear that partial instance down, retain the last good DOM, and
    // keep the old record so the next successful edit can retry replacement.
    const partial = recordsById.get(record.id);
    if (partial !== undefined && partial !== record) {
      unregisterSubtree(partial.id);
      for (const node of partial.nodes) node.parentNode?.removeChild(node);
    }
    remember(record);
    anchor?.parentNode?.removeChild(anchor);
    throw error;
  }
}

function replaceFactory(
  previous: HotComponentFactory,
  next: HotComponentFactory,
): number {
  const records = [...(recordsByFactory.get(previous) ?? [])];
  for (const record of records) replaceRecord(record, next);
  return records.length;
}

function remountRoots(): void {
  const roots = [...recordsById.values()].filter(
    (record) => record.parent === null,
  );
  for (const root of roots) replaceRecord(root, root.factory);
}

/** Apply one accepted Vite module update to its live component instances. */
export function applyHotUpdate(
  updates: readonly HotComponentUpdate[],
  rootId: EntityId,
): void {
  if (
    updates.some(([, next, lightweight]) => next === undefined || lightweight)
  ) {
    remountRoots();
    return;
  }
  let replacements = 0;
  for (const [previous, next] of updates) {
    if (next !== undefined) replacements += replaceFactory(previous, next);
  }
  if (replacements === 0) markDirtySubtree(rootId);
}

/*
 * The compiler's components (`wiki/compiler/project.md`, "Hot replacement").
 *
 * Each module-level component is defined under a key that stays the same across edits
 * (`./App.tsx#App`). Importing this module installs hooks that remember every instance a value
 * slot or a mount creates. A module evaluated again after an edit defines new functions under the
 * same keys; `acceptComponents()`, called by the module's hot boundary, then mounts each live
 * instance of a changed key again with the new function, in place, with the same props. State in
 * modules that were not evaluated again, and every other instance, is kept. So is the replaced
 * instance's own state that starts from a value written in its code (`keepState`).
 */

interface ComponentRecord {
  readonly key: string;
  /** The definition this instance was mounted with. */
  readonly definition: Function;
  readonly mount: ComponentMount;
  readonly nodes: Node[];
  /** The application it was mounted in: its writes and renders are that application's. */
  readonly application: ApplicationRuntime;
  /** After an edit that threw: the state its instance held, for the edit that corrects it. */
  readonly kept?: KeptState;
}

type CompiledComponent = (
  id: string, parent: string | null, props: ComponentMount['cell'], namespace?: 'html' | 'svg',
) => unknown;

/** Each key's newest definition, and the key of every definition seen. */
const newestDefinitions = new Map<string, Function>();
const definitionKeys = new WeakMap<Function, string>();
/** Keys defined again since the last `acceptComponents()`. */
const redefinedKeys = new Set<string>();
const componentsById = new Map<EntityId, ComponentRecord>();

/** The root nodes of what a component gave. They are its caller's to place: here they are only looked at. */
function outputNodes(output: unknown): Node[] {
  return output === null || output === undefined ? [] : lookAtNodes(output as Node);
}

function lookAtNodes(root: Node): Node[] {
  if (root.nodeType !== 11 /* DOCUMENT_FRAGMENT */) return [root];
  return inPlace === null ? Array.from(root.childNodes) : inPlace.look(root);
}

/** @internal Tests: every instance this module holds a record of, and so the nodes of. */
export function heldInstances(): EntityId[] {
  return [...componentsById.keys(), ...recordsById.keys()];
}

/** The only way a component record is saved: on mount, and after a replacement or a failed one. */
function rememberComponent(record: ComponentRecord): void {
  ensureDisposeHook();
  ensureDisposable(record.mount.id, record.mount.parent);
  componentsById.set(record.mount.id, record);
  for (const node of record.nodes) {
    // `return <Rows rows={rows} />`: the element is the output of both, and `Rows` wrote its markup.
    const maker = owners.get(node);
    if (maker !== undefined && maker !== record && isMounted(maker) && isInside(maker, record)) continue;
    owners.set(node, record);
  }
}

function isMounted(record: ComponentRecord): boolean {
  return componentsById.get(record.mount.id) === record;
}

function isInside(record: ComponentRecord, outer: ComponentRecord): boolean {
  for (let parent = record.mount.parent; parent !== null; parent = componentsById.get(parent)?.mount.parent ?? null) {
    if (parent === outer.mount.id) return true;
  }
  return false;
}

/** Where each component key is written: its line, from the compiler (`features/hot/emit.ts`). */
const sourceLines = new Map<string, number>();

/** The compiler's note, in a development build, of the line `key`'s component starts on. */
export function componentSource(key: string, line: number): void {
  sourceLines.set(key, line);
}

/** The record whose output each root node was: a node an older record held points at it still. */
const owners = new WeakMap<Node, ComponentRecord>();

/** What the devtools show of a mounted component (`packages/devtools`, `wiki/devtools.md`). */
export interface InspectedComponent {
  readonly id: EntityId;
  readonly parent: EntityId | null;
  /** Its definition key: the module and the component, `./App.tsx#App`. */
  readonly key: string;
  /** The component's name, from its key. */
  readonly name: string;
  /** The file its key names, relative to the project (`./src/App.tsx`). */
  readonly file: string;
  /** The line it starts on, when the compiler noted it. */
  readonly line: number | null;
  /** The props object it holds now. */
  readonly props: unknown;
  /** Its root nodes. */
  readonly nodes: readonly Node[];
}

function inspected(record: ComponentRecord): InspectedComponent {
  const hash = record.key.lastIndexOf('#');
  return {
    id: record.mount.id,
    parent: record.mount.parent,
    key: record.key,
    name: hash === -1 ? record.key : record.key.slice(hash + 1),
    file: hash === -1 ? record.key : record.key.slice(0, hash),
    line: sourceLines.get(record.key) ?? null,
    props: record.mount.cell.value,
    nodes: record.nodes,
  };
}

/**
 * The innermost mounted component that made `node`: the nearest node, from `node` up, that was a
 * root node of a component still mounted. `null` outside any component, as for the devtools' own
 * nodes. Development only: the records exist only where hot replacement is loaded.
 */
export function componentAt(node: Node | null): InspectedComponent | null {
  for (let current = node; current !== null; current = current.parentNode) {
    const record = owners.get(current);
    if (record !== undefined && isMounted(record)) return inspected(record);
  }
  return null;
}

/** As `componentAt`, and also for a node that left the page with its component. */
export function makerOf(node: Node | null): InspectedComponent | null {
  for (let current = node; current !== null; current = current.parentNode) {
    const record = owners.get(current);
    if (record !== undefined) return inspected(record);
  }
  return null;
}

/**
 * Call `listener` after each update an application finishes, with that application's runtime: the
 * devtools re-read what they show, and skip their own updates. Returns the way to stop.
 */
export function onCommit(listener: (application: ApplicationRuntime) => void): () => void {
  return onCommitFinished(() => listener(getActiveApplicationRuntime()));
}

/**
 * Call `listener` when a state binding of a mounted component changes, with the component's id,
 * the binding's name and the application it belongs to (`site-notes.ts`, `noteWrite`). One
 * listener at a time. Development only: the devtools' recording.
 */
export function onWrite(listener: (id: EntityId, name: string, application: ApplicationRuntime) => void): () => void {
  return listenWrites((id, name) => listener(id, name, applicationOf(id)));
}

/** Call `listener` before an entity renders again in a commit, with the application rendering it. */
export function onRender(listener: (id: EntityId, application: ApplicationRuntime) => void): () => void {
  return onEntityRender((entity) => listener(entity.id, applicationOf(entity.id)));
}

/**
 * The application a component belongs to: the one it was mounted in. Not the active one, which a
 * write from a page-wide listener (the devtools' pointer, a commit callback) runs outside of: the
 * devtools' own `hovered` and `frame` were recorded as the page's (2026-12-06).
 */
function applicationOf(id: EntityId): ApplicationRuntime {
  return componentsById.get(id)?.application ?? getActiveApplicationRuntime();
}

/**
 * The sites noted inside `element` (`site-notes.ts`): on it and below it, leaving out what another
 * mounted component made, which is that component's to show. Development only.
 */
export function sitesWithin(element: Node): SiteNote[] {
  const found: SiteNote[] = [];
  const visit = (node: Node): void => {
    if (node !== element) {
      const record = owners.get(node);
      if (record !== undefined && isMounted(record)) return;
    }
    found.push(...notesOf(node));
    for (let child = node.firstChild; child !== null; child = child.nextSibling) visit(child);
  };
  visit(element);
  // The runtime's records, as each note is (`site-notes.ts`, `note`).
  return markHandle(found);
}

/**
 * Every site noted under `root`, whichever component made it: the whole page, for the devtools'
 * recording to compare what the page shows before and after a change. Development only.
 */
export function sitesUnder(root: Node): SiteNote[] {
  const found: SiteNote[] = [];
  const visit = (node: Node): void => {
    for (const note of notesOf(node)) found.push(note);
    for (let child = node.firstChild; child !== null; child = child.nextSibling) visit(child);
  };
  visit(root);
  return markHandle(found);
}

/** The sites noted on `node` itself. */
export function sitesOn(node: Node): readonly SiteNote[] {
  return notesOf(node);
}

/** The mounted components, in the order they came: the devtools' recording reads what each holds as it starts. */
export function mountedComponents(): EntityId[] {
  return markHandle([...componentsById.keys()]);
}

export { statesOf } from './site-notes';
export type { SiteNote, SiteRead, StateNote } from './site-notes';

/** The mounted component with this id, as `componentAt` describes it. */
export function inspectComponent(id: EntityId): InspectedComponent | null {
  const record = componentsById.get(id);
  return record === undefined ? null : inspected(record);
}

installComponentHooks({
  host: updateHostSiteNotes,
  state: startState,
  defined(component, key) {
    const previous = newestDefinitions.get(key);
    definitionKeys.set(component, key);
    newestDefinitions.set(key, component);
    if (previous !== undefined && previous !== component) redefinedKeys.add(key);
  },
  mount(component, mount) {
    const key = definitionKeys.get(component);
    // A module that was not evaluated again still holds the old function: it gets the new one.
    const definition = key === undefined ? component : newestDefinitions.get(key)!;
    const output = (definition as CompiledComponent)(mount.id, mount.parent, mount.cell, mount.namespace);
    if (key !== undefined) {
      rememberComponent({ key, definition, mount, nodes: outputNodes(output), application: getActiveApplicationRuntime() });
    }
    return output;
  },
});

/**
 * Mount every live instance of each component defined again, with its new definition. Outer
 * instances go first: their new render mounts their children with the newest definitions, so a
 * child replaced that way is not replaced twice.
 */
export function acceptComponents(): void {
  const keys = new Set(redefinedKeys);
  redefinedKeys.clear();
  const stale = [...componentsById.values()]
    .filter((record) => keys.has(record.key))
    .sort((left, right) => left.mount.id.length - right.mount.id.length);
  for (const record of stale) {
    const definition = newestDefinitions.get(record.key)!;
    if (componentsById.get(record.mount.id) !== record || record.definition === definition) continue;
    replaceComponent(record, definition);
  }
}

function replaceComponent(record: ComponentRecord, definition: Function): void {
  const { id, parent, cell, namespace } = record.mount;
  const first = record.nodes.find((node) => node.parentNode !== null);
  const host = first?.parentNode;
  // Not in the document: its next mount uses the new definition anyway.
  if (first === undefined || host === null || host === undefined) return;
  const anchor = first.ownerDocument!.createComment('aw:hot');
  host.insertBefore(anchor, first);

  const taken = takeState(id);
  // An edit that threw left the state for the next one, which finds no instance to take it from.
  const kept = taken.size > 0 ? taken : record.kept ?? taken;
  const build = (state: KeptState | null): Node[] => {
    cell.receive = null;
    return mountWith(state, () => outputNodes((definition as CompiledComponent)(id, parent, cell, namespace)));
  };
  let nodes: Node[];
  try {
    try {
      nodes = build(kept);
    } catch (error) {
      if (kept.size === 0) throw error;
      // The edited code may not take what the old code held, such as items of another shape.
      unregisterSubtree(id);
      nodes = build(null);
    }
  } catch (error) {
    // Keep the last good DOM and record, so the next edit that compiles can replace it.
    unregisterSubtree(id);
    anchor.remove();
    rememberComponent({ ...record, kept });
    throw error;
  }
  for (const node of record.nodes) node.parentNode?.removeChild(node);
  for (const node of nodes) host.insertBefore(node, anchor);
  anchor.remove();
  rememberComponent({ key: record.key, definition, mount: record.mount, nodes, application: record.application });

  // An application root: unmounting it removes its nodes, which are now these.
  const application = parent === null ? mountStore().mountedRoots.get(id) : undefined;
  if (application !== undefined) {
    const owned = application.nodes as Node[];
    owned.splice(0, owned.length, ...nodes);
  }
}

/**
 * A compiled module starts evaluating, which in a dev server happens again after an edit: the
 * effects its previous evaluation started at module scope stop, before the new ones start.
 */
export function moduleEvaluating(path: string): void {
  unregisterSubtree(`aw:effects:${path}`);
}

/** Remove stale module-owned singleton entities before reevaluation. */
export function disposeHotModule(moduleId: string, rootId: EntityId): void {
  const encoded = encodeURIComponent(moduleId);
  const computed = `${rootId}/$computed/${encoded}#`;
  const effects = `${rootId}/$module-effects/${encoded}/`;
  for (const id of [...registeredIds()]) {
    if (id.startsWith(computed) || id.startsWith(effects)) {
      unregisterSubtree(id);
    }
  }
}
