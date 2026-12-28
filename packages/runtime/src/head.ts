/**
 * `<head>` in a component: its title, meta and link tags go into the document's head while the
 * component is on the page (`wiki/compiler/head.md`).
 *
 * The compiler turns `<head>…</head>` into `headValue(<>…</>)`, a value its site shows like any
 * other. Showing it puts nothing where it is written: the tags are built, and kept up to date by
 * their own bindings, in a holder off the page. After each block mounts, updates or goes away, the
 * page's head is worked out again:
 *
 * - tags are keyed: `title`, `meta[name]`, `meta[property]`, `link[rel=canonical]`. For each key
 *   the block of the deepest component wins, and of two at one depth the later one, so a page's
 *   title replaces its layout's;
 * - other tags (`meta[charset]`, a stylesheet link) all show;
 * - what `index.html` has for a key is set aside while a block sets that key, and comes back
 *   when none does.
 *
 * In a browser the winners are copied into `document.head`, marked `data-aw-head`. On a server
 * nothing is copied: the render's winners are read once (`serverPageHead`) and written into the
 * page's head by `@auwla/server`, which keeps the template's overridden tags in a
 * `<template data-aw-head-original>` so the browser can bring them back.
 *
 * A renderer with no document head, such as a native desktop window, gives the application a
 * head target (`setHeadTarget`). The winners go to it as plain data each time they are worked
 * out, and the renderer shows what its host supports: a window shows the title.
 *
 * A block can also hold window menus: `<menu label="File">` holding `<menuitem label="New"
 * onSelect={…}>` items and nested menus. They are not head tags: a browser's head and a server's
 * page leave them out, and only a head target receives them (`HeadTarget.showMenus`). Menus of
 * the same label combine, in the order the blocks' tags are worked out, so a layout's File menu
 * and a page's File items show as one menu. The renderer reports a chosen item by its id
 * (`selectHeadMenuItem`), which runs the item's `onSelect`.
 */
import { getActiveApplicationRuntime, getExtensionStore, type Entity } from './kernel';
import { getActiveEnvironment } from './kernel';
import { childSlot, createRenderValue, disposeSlot, type RenderOwner, type RenderProgram, type ValueSlot } from './render-value';
import { isServerView, rendersViews, type ServerView } from './view';
import { serverViews } from './view-bridge';

/** What a server holds a block's tags in: a view, or a text view. */
type Tags = Pick<ServerView, 'elements'>;

/** One mounted `<head>` block. */
interface Block {
  /** The entity it belongs to. */
  readonly entity: RenderOwner['entity'];
  readonly holder: DocumentFragment | Tags;
  readonly depth: number;
  readonly order: number;
}

/** One tag the head shows, as plain data for a renderer with no document head (`HeadTarget`). */
export interface HeadTag {
  /** What it replaces for: `title`, `meta:name:description`. Null for a tag every block shows. */
  readonly key: string | null;
  /** The tag's name: `title`, `meta` or `link`. */
  readonly tag: string;
  /** Its attributes, in order. */
  readonly attributes: readonly (readonly [string, string])[];
  /** Its text: a title's words. */
  readonly text: string;
}

/** One item of a window menu, as plain data for a head target (`HeadTarget.showMenus`). */
export interface HeadMenuItem {
  readonly kind: 'item';
  /** What `selectHeadMenuItem` takes to run the item's `onSelect`. */
  readonly id: number;
  readonly label: string;
  /** The keys that choose it, as written: `CmdOrCtrl+N`. Null when it has none. */
  readonly shortcut: string | null;
  readonly disabled: boolean;
}

/** A window menu, or a submenu inside one, as plain data for a head target. */
export interface HeadMenu {
  readonly kind: 'menu';
  readonly label: string;
  readonly entries: readonly (HeadMenu | HeadMenuItem)[];
}

/**
 * Where a renderer with no document head shows the page's head. `show` receives the winning tags
 * after each block mounts, updates or goes away, and an empty list once no block is left, when the
 * renderer goes back to its own default (a window's original title).
 *
 * `showMenus`, when the renderer has window menus, receives the blocks' menus at the same times,
 * and an empty list once none is left.
 */
export interface HeadTarget {
  show(tags: readonly HeadTag[]): void;
  showMenus?(menus: readonly HeadMenu[]): void;
}

interface HeadStore {
  readonly blocks: Set<Block>;
  order: number;
  /** Browser: the copy shown for each key, and for each unkeyed tag by the tag it copies. */
  readonly copies: Map<string | Element, Element>;
  /** Browser: `index.html`'s tag for each key, read the first time a block mounts. */
  originals: Map<string, Element> | null;
  /** Browser: where each original was while a block covers it, so it comes back to its place. */
  readonly places: Map<string, Comment>;
  /** A renderer with no document head: where the winners go instead (`setHeadTarget`). */
  target: HeadTarget | null;
  /** The menu items shown last, by the id the target was given for each. */
  readonly menuItems: Map<number, Element>;
  /** Each menu item element's id, kept while the element lives, so it keeps its id across updates. */
  readonly itemIds: WeakMap<Element, number>;
  nextItemId: number;
}

const MARK = 'data-aw-head';
const ORIGINAL = 'data-aw-head-original';

function store(): HeadStore {
  return getExtensionStore('aw:head', () => ({
    blocks: new Set(),
    order: 0,
    copies: new Map(),
    originals: null,
    places: new Map(),
    target: null,
    menuItems: new Map(),
    itemIds: new WeakMap(),
    nextItemId: 0,
  }));
}

/**
 * Show the active application's head through `target`, for a renderer whose document has no head.
 * Call it inside the application's runtime (`runWithApplicationRuntime`), before mounting. The
 * target is shown the current winners at once, so setting it later misses nothing. `null` removes it.
 */
export function setHeadTarget(target: HeadTarget | null): void {
  const state = store();
  state.target = target;
  showTarget(state);
}

/** Give the head target, when there is one, the current winners and menus. */
function showTarget(state: HeadStore): void {
  const target = state.target;
  if (target === null) {
    return;
  }

  target.show(headTags(state));
  target.showMenus?.(headMenus(state));
}

/**
 * Run the `onSelect` of the menu item the head target was given `id` for, as a renderer does when
 * its window's menu item is chosen. Call it inside the application's runtime. Returns whether an
 * item ran: an id from menus shown before the last change, or a disabled item, runs nothing.
 */
export function selectHeadMenuItem(id: number): boolean {
  const item = store().menuItems.get(id);
  if (item === undefined || item.getAttribute('disabled') !== null) {
    return false;
  }

  // The compiled `onSelect` listens for `select` on the item's element. A renderer whose
  // document has no Event class (a native one) gets an object with the event's type.
  const event = typeof Event === 'function' ? new Event('select') : ({ type: 'select' } as Event);
  item.dispatchEvent(event);
  return true;
}

const HEAD_PROGRAM: RenderProgram = {
  head: (holder, owner) => addBlock(holder, owner),
  mount(values, owner) {
    // Off the page: a fragment, one creation as an element was, so numbering is unchanged. On a
    // server, a view of the anchor taking the same two numbers holds the block (`viewHead`).
    let holder: DocumentFragment | ServerView;
    let show: (value: unknown) => void;
    let release: () => void;
    if (rendersViews()) {
      ({ holder, show, release } = serverViews().head(owner));
    } else {
      const document = getActiveEnvironment().document;
      const fragment = document.createDocumentFragment();
      const anchor = document.createTextNode('');
      fragment.appendChild(anchor);
      holder = fragment;
      let slot: ValueSlot | null = null;
      show = (value) => {
        (slot = childSlot(slot, anchor, value, owner, false))?.write(value);
      };
      release = () => {
        slot = disposeSlot(slot);
      };
    }
    show(values[0]);
    const state = store();
    const remove = addBlock(holder, owner);
    reconcile(state);
    return {
      nodes: [],
      update(next) {
        show(next[0]);
        reconcile(state);
      },
      dispose() {
        release();
        remove();
        reconcile(state);
      },
    };
  },
};

/**
 * Take the blocks of a part of the application out of the head, while a renderer has that part wait behind another
 * (`PageKeeper`): the title is that of the page shown. `isOf` tells the part's entities. Gives how to bring them back.
 */
export function setHeadAside(isOf: (entity: Entity) => boolean): () => void {
  const state = store();
  const aside = [...state.blocks].filter(({ entity }) => entity != null && isOf(entity));
  aside.forEach((block) => state.blocks.delete(block));
  if (aside.length > 0) {
    reconcile(state);
  }

  return () => {
    aside.forEach((block) => state.blocks.add(block));
    if (aside.length > 0) {
      reconcile(state);
    }
  };
}

function addBlock(holder: Block['holder'], owner: RenderOwner): () => void {
  const state = store();
  const block: Block = { entity: owner.entity, holder, depth: depthOf(owner), order: ++state.order };
  state.blocks.add(block);
  return () => { state.blocks.delete(block); };
}

/** What `<head>…</head>` in markup compiles to. */
export function headValue(children: unknown): object {
  return createRenderValue(HEAD_PROGRAM, [children]);
}

function depthOf(owner: RenderOwner): number {
  return owner.entity?.depth ?? 0;
}

/** A tag's key, or null when every such tag shows. */
function keyOf(element: Element): string | null {
  const tag = element.tagName.toLowerCase();
  if (tag === 'title') return 'title';
  if (tag === 'meta') {
    const name = element.getAttribute('name');
    if (name !== null) return `meta:name:${name}`;
    const property = element.getAttribute('property');
    if (property !== null) return `meta:property:${property}`;
    return null;
  }
  if (tag === 'link' && element.getAttribute('rel') === 'canonical') return 'link:canonical';
  return null;
}

/** The blocks in the order their tags are worked out: shallowest first, then the earlier one. */
function orderedBlocks(state: HeadStore): Block[] {
  return [...state.blocks].sort((left, right) => left.depth - right.depth || left.order - right.order);
}

/** A window menu, which is not a head tag (`HeadMenu`). */
function isMenu(element: Element): boolean {
  return element.tagName.toLowerCase() === 'menu';
}

/** The tags to show, in order: winners by key, then every unkeyed tag. Menus are not tags. */
function chosen(state: HeadStore): { readonly keyed: Map<string, Element>; readonly unkeyed: Element[] } {
  const keyed = new Map<string, Element>();
  const unkeyed: Element[] = [];
  for (const block of orderedBlocks(state)) {
    for (const element of tagsOf(block.holder)) {
      if (isMenu(element)) continue;
      const key = keyOf(element);
      if (key === null) unkeyed.push(element);
      else keyed.set(key, element);
    }
  }
  return { keyed, unkeyed };
}

function elementsOf(parent: Node): Element[] {
  return Array.from(parent.childNodes).filter((node): node is Element => node.nodeType === 1);
}

/** A block's tags. On a server they are written in views, which give their elements to read. */
function tagsOf(holder: Block['holder']): Element[] {
  // Not by its `elements`: a native renderer's nodes have a form's fields under that name.
  if (!('childNodes' in holder)) return holder.elements();
  const tags: Element[] = [];
  for (const node of Array.from(holder.childNodes)) {
    if (isServerView(node)) tags.push(...node.elements());
    else if (node.nodeType === 1) tags.push(node as Element);
  }
  return tags;
}

/** The winners as plain data, in the order the head shows them (`HeadTag`). */
function headTags(state: HeadStore): HeadTag[] {
  const { keyed, unkeyed } = chosen(state);
  const tags: HeadTag[] = [];

  for (const [key, element] of keyed) {
    tags.push(headTag(key, element));
  }

  for (const element of unkeyed) {
    tags.push(headTag(null, element));
  }

  return tags;
}

/** A menu being built up from the blocks' menus of the same label. */
interface MenuDraft {
  readonly kind: 'menu';
  readonly label: string;
  readonly entries: (MenuDraft | HeadMenuItem)[];
}

/**
 * The blocks' window menus as plain data (`HeadMenu`), with menus of the same label combined, and
 * the ids of their items recorded for `selectHeadMenuItem`.
 */
function headMenus(state: HeadStore): HeadMenu[] {
  state.menuItems.clear();
  const menus: MenuDraft[] = [];

  for (const block of orderedBlocks(state)) {
    for (const element of tagsOf(block.holder)) {
      if (isMenu(element)) {
        addMenu(menus, readMenu(state, element));
      }
    }
  }

  return menus;
}

/** A `<menu>` element as data: its label, and its items and submenus in order. */
function readMenu(state: HeadStore, element: Element): MenuDraft {
  const entries: (MenuDraft | HeadMenuItem)[] = [];

  for (const child of elementsOf(element)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'menu') {
      addMenu(entries, readMenu(state, child));
    } else if (tag === 'menuitem') {
      entries.push(readMenuItem(state, child));
    }
  }

  return { kind: 'menu', label: element.getAttribute('label') ?? '', entries };
}

function readMenuItem(state: HeadStore, element: Element): HeadMenuItem {
  let id = state.itemIds.get(element);
  if (id === undefined) {
    id = ++state.nextItemId;
    state.itemIds.set(element, id);
  }
  state.menuItems.set(id, element);

  return {
    kind: 'item',
    id,
    label: element.getAttribute('label') ?? '',
    shortcut: element.getAttribute('shortcut'),
    disabled: element.getAttribute('disabled') !== null,
  };
}

/** Add `menu` to `entries`, or its entries to the menu already there with the same label. */
function addMenu(entries: (MenuDraft | HeadMenuItem)[], menu: MenuDraft): void {
  const same = entries.find((entry): entry is MenuDraft => entry.kind === 'menu' && entry.label === menu.label);
  if (same === undefined) {
    entries.push(menu);
    return;
  }

  for (const entry of menu.entries) {
    if (entry.kind === 'menu') {
      addMenu(same.entries, entry);
    } else {
      same.entries.push(entry);
    }
  }
}

function headTag(key: string | null, element: Element): HeadTag {
  return {
    key,
    tag: element.tagName.toLowerCase(),
    attributes: attributesOf(element),
    text: element.textContent ?? '',
  };
}

function reconcile(state: HeadStore): void {
  const document = getActiveEnvironment().document as Document;
  const head = (document as { head?: HTMLHeadElement | null }).head;
  if (head == null) {
    // A renderer with no document head shows the winners and menus itself (`setHeadTarget`). A
    // server's document has neither: its render's tags are read at the end (`serverPageHead`).
    showTarget(state);
    return;
  }
  state.originals ??= readOriginals(head);
  const { keyed, unkeyed } = chosen(state);

  const shown = new Set<string | Element>();
  for (const [key, source] of keyed) {
    shown.add(key);
    show(state, head, key, source);
    const original = state.originals.get(key);
    if (original?.parentNode === head) {
      const place = head.ownerDocument.createComment(`aw-head ${key}`);
      head.insertBefore(place, original);
      head.removeChild(original);
      state.places.set(key, place);
    }
  }
  for (const source of unkeyed) {
    shown.add(source);
    show(state, head, source, source);
  }
  for (const [id, copy] of state.copies) {
    if (shown.has(id)) continue;
    copy.remove();
    state.copies.delete(id);
    if (typeof id === 'string') restore(state, head, id);
  }
  // With no block left, everything is back: the next block reads the head afresh, as it is then
  // (after hot replacement, or another app mounted in this runtime).
  if (state.blocks.size === 0) state.originals = null;
}

/** Put `index.html`'s tag for `key` back where it was, or at the end of the head. */
function restore(state: HeadStore, head: HTMLHeadElement, key: string): void {
  const original = state.originals?.get(key);
  const place = state.places.get(key);
  state.places.delete(key);
  if (original === undefined || original.parentNode === head) return;
  if (place?.parentNode === head) {
    head.insertBefore(original, place);
    head.removeChild(place);
  } else {
    head.appendChild(original);
  }
}

/** Show `source` in `head` as the copy kept under `id`, made or brought up to date. */
function show(state: HeadStore, head: HTMLHeadElement, id: string | Element, source: Element): void {
  let copy = state.copies.get(id);
  if (copy === undefined || copy.tagName !== source.tagName) {
    copy?.remove();
    copy = head.ownerDocument.createElement(source.tagName.toLowerCase());
    state.copies.set(id, copy);
  }
  for (const { name } of Array.from(copy.attributes)) {
    if (name !== MARK && !source.hasAttribute(name)) copy.removeAttribute(name);
  }
  for (const [name, value] of attributesOf(source)) {
    if (copy.getAttribute(name) !== value) copy.setAttribute(name, value);
  }
  copy.setAttribute(MARK, '');
  const text = source.textContent ?? '';
  if (copy.textContent !== text) copy.textContent = text;
  if (copy.parentNode !== head) head.appendChild(copy);
}

/**
 * `index.html`'s keyed tags, as it was before any block: in the head, or kept by the server in a
 * `<template data-aw-head-original>` because the page it rendered overrode them. The tags the
 * server wrote for its render are dropped: the blocks show their own.
 */
function readOriginals(head: HTMLHeadElement): Map<string, Element> {
  const originals = new Map<string, Element>();
  for (const element of elementsOf(head)) {
    if (element.hasAttribute(MARK)) {
      element.remove();
      continue;
    }
    if (element.tagName === 'SCRIPT' && element.hasAttribute(ORIGINAL)) {
      try {
        const entries = JSON.parse(element.textContent ?? '[]') as unknown;
        if (Array.isArray(entries)) {
          const holder = head.ownerDocument.createElement('template');
          holder.innerHTML = entries.filter((entry): entry is string => typeof entry === 'string').join('');
          for (const kept of elementsOf(holder.content)) {
            const key = keyOf(kept);
            if (key !== null) originals.set(key, head.ownerDocument.importNode(kept, true) as Element);
          }
        }
      } catch {
        // Ignore malformed original-head payloads.
      }
      element.remove();
      continue;
    }
    if (element.tagName === 'TEMPLATE' && element.hasAttribute(ORIGINAL)) {
      for (const kept of elementsOf((element as HTMLTemplateElement).content)) {
        const key = keyOf(kept);
        if (key !== null) originals.set(key, head.ownerDocument.importNode(kept, true) as Element);
      }
      element.remove();
      continue;
    }
    const key = keyOf(element);
    if (key !== null && !originals.has(key)) originals.set(key, element);
  }
  return originals;
}

/** One tag the server writes into the page's head, and the key it replaces the template's for. */
export interface ServerHeadTag {
  readonly key: string | null;
  readonly html: string;
}

/**
 * The tags this render's blocks show, for the server to write into the page's head. Call it inside
 * the render's application runtime, after the first render.
 */
export function serverPageHead(): readonly ServerHeadTag[] {
  const state = getActiveApplicationRuntime().state.extensions.get('aw:head') as HeadStore | undefined;
  if (state === undefined) return [];
  const { keyed, unkeyed } = chosen(state);
  return [
    ...[...keyed].map(([key, element]) => ({ key, html: tagHtml(element) })),
    ...unkeyed.map((element) => ({ key: null, html: tagHtml(element) })),
  ];
}

/** A head tag as HTML, marked as the render's. Head tags hold text only. */
function tagHtml(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const attributes = [...attributesOf(element), [MARK, ''] as const]
    .map(([name, value]) => (value === '' ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`))
    .join('');
  if (tag === 'meta' || tag === 'link' || tag === 'base') return `<${tag}${attributes}>`;
  return `<${tag}${attributes}>${escapeText(element.textContent ?? '')}</${tag}>`;
}

/** A browser element's attributes, or the server's string element's (a Map). */
function attributesOf(element: Element): [string, string][] {
  const attributes = (element as { attributes: unknown }).attributes;
  if (attributes instanceof Map) return [...(attributes as Map<string, string>)];
  return Array.from(element.attributes, (attribute) => [attribute.name, attribute.value]);
}

function escapeText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
}

export function escapeAttribute(value: string): string {
  return escapeText(value).replaceAll('"', '&quot;');
}
