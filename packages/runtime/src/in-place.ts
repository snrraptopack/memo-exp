/**
 * Leaves a server's nodes where they are in the page while the program takes them over
 * (`wiki/compiler/delivery.md`, "Nodes stay in the page"). Loaded with `adoption.ts` only.
 *
 * A program often shows content in a fragment first, and its caller then puts the fragment in the
 * page. A server's content is in the page already, and a node that leaves is laid out and painted
 * again. So the nodes stay, and what the fragment holds beside them, its anchors, comes to them. From
 * then on the fragment stands for that stretch of the page: two comments mark it until the caller
 * asks for the fragment's nodes.
 */
import type { InPlace } from './place-nodes';

/** A fragment, and the stretch of the page between `start` and `end` that it stands for. */
interface StandIn {
  readonly fragment: Node;
  readonly start: Comment;
  readonly end: Comment;
  /**
   * The fragment of a template with several roots. The program may use the roots one by one and never
   * ask for the fragment, so one that is left means nothing.
   */
  readonly template: boolean;
}

export interface Adopting extends InPlace {
  /** `node` is the root of something the program builds now, and it expects the program to place it. */
  claim(node: Node): void;
  /** A fragment that stands for `nodes`, a template's roots, or null when they can't stay where they are. */
  standFor(nodes: readonly Node[]): Node | null;
  /**
   * Ends the take-over: content that nobody asked for leaves the page, and no mark stays. When the
   * program rendered (`whole`), what it began and never placed leaves too, as content does whose
   * request failed half way.
   */
  finish(whole: boolean): void;
}

/**
 * `waiting` holds the server's nodes that no creation took yet, `settle` ends what the last template
 * says of its nodes' order (`unlink`), and `beforeLeaving` hears of a node that must move after all.
 */
export function createInPlace(
  waiting: ReadonlySet<Node>,
  settle: () => void,
  beforeLeaving: (node: Node) => void,
): Adopting {
  const standIns = new Map<Node, StandIn>();
  const marks = new Map<Node, StandIn>();
  /** The server's nodes that were claimed and not placed yet. */
  const claimed = new Set<Node>();

  /** What follows `node`, past any mark. */
  function after(node: Node): Node | null {
    let next = node.nextSibling;
    while (next !== null && marks.has(next)) next = next.nextSibling;
    return next;
  }

  function mark(fragment: Node, first: Node, last: Node, template: boolean): void {
    const page = first.parentNode!;
    const document = first.ownerDocument!;
    const standIn: StandIn = { fragment, start: document.createComment(''), end: document.createComment(''), template };
    page.insertBefore(standIn.start, first);
    page.insertBefore(standIn.end, last.nextSibling);
    standIns.set(fragment, standIn);
    marks.set(standIn.start, standIn);
    marks.set(standIn.end, standIn);
  }

  function forget(standIn: StandIn): void {
    for (const comment of [standIn.start, standIn.end]) {
      marks.delete(comment);
      comment.parentNode?.removeChild(comment);
    }
    standIns.delete(standIn.fragment);
  }

  /** The nodes a fragment stands for, which it then no longer does. */
  function release(standIn: StandIn): Node[] {
    const nodes: Node[] = [];
    let node = standIn.start.nextSibling;
    while (node !== null && node !== standIn.end) {
      const inner = marks.get(node);
      if (inner === undefined) {
        if (!waiting.has(node)) nodes.push(node);
        node = node.nextSibling;
      } else if (inner.template || node !== inner.start) {
        const next: ChildNode | null = node.nextSibling;
        marks.delete(node);
        node.parentNode!.removeChild(node);
        node = next;
      } else {
        // Made, but not for this: what nobody asked for is not part of what is around it.
        const next: ChildNode | null = inner.end.nextSibling;
        withdraw(inner);
        node = next;
      }
    }
    forget(standIn);
    return nodes;
  }

  /** Takes what a fragment stands for out of the page, into the fragment. */
  function withdraw(standIn: StandIn): void {
    for (const node of release(standIn)) {
      beforeLeaving(node);
      standIn.fragment.appendChild(node);
    }
  }

  function expand(nodes: readonly Node[]): readonly Node[] {
    settle();
    if (!nodes.some((node) => node.nodeType === 11)) return nodes;
    return nodes.flatMap((node) => {
      if (node.nodeType !== 11) return [node];
      const standIn = standIns.get(node);
      return standIn === undefined ? Array.from(node.childNodes) : release(standIn);
    });
  }

  /** The nodes that `expand` would give for `fragment`, with every mark left where it is. */
  function look(fragment: Node): Node[] {
    settle();
    const standIn = standIns.get(fragment);
    if (standIn === undefined) return Array.from(fragment.childNodes);
    const nodes: Node[] = [];
    for (let node = standIn.start.nextSibling; node !== null && node !== standIn.end; node = node.nextSibling) {
      const inner = marks.get(node);
      if (inner === undefined) {
        if (!waiting.has(node)) nodes.push(node);
      } else if (!inner.template && node === inner.start) {
        node = inner.end;
      }
    }
    return nodes;
  }

  /** The element in the page that holds some of `nodes`, when those follow each other there. */
  function pageOf(nodes: readonly Node[], parent: Node): Node | null {
    let page: Node | null = null;
    let previous: Node | null = null;
    for (const node of nodes) {
      const holder = node.parentNode;
      if (holder === null || (holder !== parent && holder.nodeType === 11)) continue;
      if (previous === null) page = holder;
      else if (holder !== page || after(previous) !== node) return null;
      previous = node;
    }
    return page;
  }

  /** Puts those of `nodes` that are new beside the ones that are in `page`. */
  function gather(nodes: readonly Node[], page: Node): void {
    const first = nodes.findIndex((node) => node.parentNode === page);
    for (let index = 0; index < first; index++) page.insertBefore(nodes[index]!, nodes[first]!);
    for (let index = first + 1; index < nodes.length; index++) {
      const node = nodes[index]!;
      if (node.parentNode !== page) page.insertBefore(node, nodes[index - 1]!.nextSibling);
    }
  }

  /** Moves `before`, and the anchors between it and `first`, to after `last`. False when `first` doesn't follow. */
  function passAnchors(page: Node, first: Node, last: Node, before: Node): boolean {
    const anchors: Node[] = [];
    let node: Node | null = before;
    for (; node !== null && node !== first && node.nodeType !== 1; node = node.nextSibling) anchors.push(node);
    if (node !== first) return false;
    const next = last.nextSibling;
    for (const anchor of anchors) page.insertBefore(anchor, next);
    return true;
  }

  return {
    expand,
    look,
    beforeLeaving,

    claim: (node) => { claimed.add(node); },

    place(parent, nodes, before) {
      for (const node of nodes) claimed.delete(node);
      const page = pageOf(nodes, parent);
      if (page === null) return false;
      if (page !== parent && parent.nodeType !== 11) return false;
      gather(nodes, page);
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (page === parent) return before === null || after(last) === before || passAnchors(page, first, last, before);

      // `parent` is a fragment: what it holds comes to the page, around the nodes.
      let start = first;
      let end = last;
      let isAfter = false;
      for (const held of Array.from(parent.childNodes)) {
        isAfter ||= held === before;
        if (isAfter) {
          page.insertBefore(held, end.nextSibling);
          end = held;
        } else {
          page.insertBefore(held, first);
          if (start === first) start = held;
        }
      }
      mark(parent, start, end, false);
      return true;
    },

    standFor(nodes) {
      const known = nodes.filter((node) => node.parentNode !== null);
      const page = known[0]?.parentNode;
      if (page == null || page.nodeType === 11) return null;
      for (let index = 1; index < known.length; index++) {
        // Between two roots there may be content that waits for a slot, and nothing else.
        let node = known[index - 1]!.nextSibling;
        while (node !== null && node !== known[index] && (waiting.has(node) || node.nodeType !== 1)) node = node.nextSibling;
        if (node !== known[index]) return null;
      }
      // A slot's anchor goes before the content that waits for it, as in an element (`fitTemplate`).
      let first = known[0]!;
      if (nodes[0] !== first) {
        while (first.previousSibling !== null && waiting.has(first.previousSibling)) first = first.previousSibling;
      }
      for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index]!;
        if (node.parentNode === null) page.insertBefore(node, index === 0 ? first : nodes[index - 1]!.nextSibling);
      }
      const fragment = nodes[0]!.ownerDocument!.createDocumentFragment();
      mark(fragment, nodes[0]!, nodes[nodes.length - 1]!, true);
      return fragment;
    },

    finish(whole) {
      if (whole) {
        for (const node of claimed) node.parentNode?.removeChild(node);
      }
      for (const standIn of [...standIns.values()]) {
        if (standIns.get(standIn.fragment) !== standIn) continue;
        if (standIn.template) forget(standIn);
        else withdraw(standIn);
      }
      for (const comment of [...marks.keys()]) comment.parentNode?.removeChild(comment);
    },
  };
}
