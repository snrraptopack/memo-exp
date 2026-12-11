/**
 * stream-regions.ts — out-of-order region streaming.
 *
 * After the shell is sent, the request render keeps running. Every pending
 * data read sits inside a compiler-owned marker range (`aw:g`, `aw:c`,
 * `aw:l`), so each settlement re-serializes those ranges and sends the ones
 * that changed, outermost first, as `<template>` chunks in completion order.
 * An inline script patches them into place before the browser program mounts;
 * afterwards the mounted root owns its DOM and only receives the data.
 */

import type { SerializedDataState, SerializedSourceRecord } from '@auwla/data';
import { escapeJsonForScriptTag } from './json-script';
import type { StringRenderableNode } from './string-document';
import { isPageContent } from '@auwla/runtime';

const RANGE_OPEN = /^aw:([cgl]):(.+)$/;
const PAIRED_OPEN = /^aw:[rcgl]:/;

interface MarkerRange {
  readonly id: string;
  readonly open: StringRenderableNode;
  readonly close: StringRenderableNode;
}

export interface ChangedRegion {
  readonly id: string;
  readonly html: string;
}

function commentData(node: StringRenderableNode): string | null {
  return node.nodeType === 8 ? (node as unknown as { data: string }).data : null;
}

function closeOf(open: StringRenderableNode): StringRenderableNode | null {
  let depth = 0;
  for (let node = open.nextSibling; node !== null; node = node.nextSibling) {
    const data = commentData(node);
    if (data === null) continue;
    if (PAIRED_OPEN.test(data)) depth++;
    else if (data === '/aw') {
      if (depth === 0) return node;
      depth--;
    }
  }
  return null;
}

/** Outermost marker ranges in [first, end), descending through ordinary nodes. */
function rangesIn(
  first: StringRenderableNode | null,
  end: StringRenderableNode | null,
  found: MarkerRange[] = [],
): MarkerRange[] {
  for (let node = first; node !== null && node !== end; node = node.nextSibling) {
    const match = RANGE_OPEN.exec(commentData(node) ?? '');
    const close = match === null ? null : closeOf(node);
    if (match !== null && close !== null) {
      found.push({ id: match[2]!, open: node, close });
      node = close;
    } else if (node.firstChild !== null) {
      rangesIn(node.firstChild, null, found);
    }
  }
  return found;
}

/**
 * A node as numbered streaming walks it: a string document node, or a server view
 * (`view.ts`), which has no child nodes and gives its root elements and its holes' contents as
 * `streamParts` instead. A view's root element carries its number as `creation`.
 */
export interface StreamNode {
  readonly nodeType: number;
  readonly firstChild: StreamNode | null;
  readonly nextSibling: StreamNode | null;
  readonly creation?: string;
  streamParts?(): StreamNode[];
  toString(markers: boolean, initialTexts?: boolean): string;
}

/**
 * Outermost numbered elements in `node`'s children, descending through other nodes. The compiler
 * output has no marker ranges: each node a program creates carries its number (`<!--[N-->`,
 * `runtime/src/adoption.ts`), and an element among them is a region the browser can replace.
 */
function creationsIn(node: StreamNode, creationOf: (node: StreamNode) => string | undefined, found: StreamNode[] = []): StreamNode[] {
  const visit = (child: StreamNode): void => {
    if (child.nodeType === 1 && creationOf(child) !== undefined) found.push(child);
    else creationsIn(child, creationOf, found);
  };
  if (node.streamParts !== undefined) {
    for (const part of node.streamParts()) visit(part);
    return found;
  }
  for (let child = node.firstChild; child !== null; child = child.nextSibling) visit(child);
  return found;
}

/**
 * Whether two HTML strings differ only where a progressive page's HTML went from `before` to
 * `after`, which the source delta carries with the page's own regions. Unique request-generation
 * attributes make each page's extent exact.
 */
function sameApartFromPages(previous: string, current: string, pageChanges: readonly { before: string; after: string }[]): boolean {
  if (previous === current) return true;
  if (pageChanges.length === 0) return false;
  let before = previous, after = current;
  for (const [index, page] of pageChanges.entries()) {
    const token = `<!--aw:page-progress:${index}-->`;
    before = before.replaceAll(page.before, token); after = after.replaceAll(page.after, token);
  }
  return before === after;
}

/** Remembers each range as last sent and reports the ones that changed. */
export class RegionTracker {
  readonly #sent = new Map<string, string>();
  /** For numbered regions: each one's HTML with the numbered elements inside it left out. */
  readonly #sentOwn = new Map<string, string>();

  private readonly creationOf?: (node: StreamNode) => string | undefined;

  /**
   * `numberOf` gives a node's number when the page is numbered (compiler output), whose regions
   * are its numbered elements rather than marker ranges. A view's root element carries its own.
   */
  constructor(
    private readonly root: StringRenderableNode,
    private readonly serialize: (node: StreamNode) => string,
    numberOf?: (node: StreamNode) => string | undefined,
  ) {
    if (numberOf !== undefined) this.creationOf = (node) => node.creation ?? numberOf(node);
    if (numberOf === undefined) this.#record(rangesIn(root, null));
    else this.#recordCreations(this.#topCreations());
  }

  /**
   * The outermost numbered elements: the root itself when it is one. A component's root element
   * (`<main>`) is creation 0; before 2026-11-22 only the numbered elements inside it were
   * regions, so content a value slot put straight into it (a server page, shown when its first
   * frame arrived) changed no region and reached the browser only when the document ended.
   */
  #topCreations(): StreamNode[] {
    return this.root.nodeType === 1 && this.creationOf!(this.root) !== undefined
      ? [this.root]
      : creationsIn(this.root, this.creationOf!);
  }

  /** Changed ranges, outermost first; a sent range carries its descendants. */
  changes(pageChanges: readonly { before: string; after: string }[] = []): ChangedRegion[] {
    const changed: ChangedRegion[] = [];
    if (this.creationOf === undefined) this.#diff(rangesIn(this.root, null), changed, pageChanges);
    else this.#diffCreations(this.#topCreations(), changed, pageChanges);
    return changed;
  }

  /** A numbered element's HTML, and that HTML with each numbered element inside it held out. */
  #creationHtml(node: StreamNode): { html: string; own: string } {
    const html = this.serialize(node);
    let own = html;
    // Each inner element's HTML starts with its own unique number, so it occurs once.
    for (const inner of creationsIn(node, this.creationOf!)) {
      own = own.replace(this.serialize(inner), `<!--${this.creationOf!(inner)}-->`);
    }
    return { html, own };
  }

  #recordCreations(nodes: readonly StreamNode[]): void {
    for (const node of nodes) {
      const id = this.creationOf!(node)!;
      const { html, own } = this.#creationHtml(node);
      this.#sent.set(id, html);
      this.#sentOwn.set(id, own);
      this.#recordCreations(creationsIn(node, this.creationOf!));
    }
  }

  /**
   * An element whose own HTML changed is sent whole; one whose change is all inside its numbered
   * elements sends those instead, so a settled region replaces only itself. A region the browser
   * never received came inside a sent one.
   */
  #diffCreations(nodes: readonly StreamNode[], changed: ChangedRegion[], pageChanges: readonly { before: string; after: string }[]): void {
    for (const node of nodes) {
      const id = this.creationOf!(node)!;
      const { html, own } = this.#creationHtml(node);
      const previous = this.#sent.get(id);
      if (previous === html) continue;
      if (previous !== undefined && sameApartFromPages(this.#sentOwn.get(id)!, own, pageChanges)) {
        // A progressive page's own regions travel in its source delta (`#diff`).
        this.#diffCreations(creationsIn(node, this.creationOf!), changed, pageChanges);
        this.#sent.set(id, html);
        this.#sentOwn.set(id, own);
        continue;
      }
      if (previous !== undefined) changed.push({ id: `[${id}`, html });
      this.#recordCreations([node]);
    }
  }

  #html(range: MarkerRange): string {
    let html = '';
    for (let node = range.open.nextSibling; node !== null && node !== range.close; node = node.nextSibling) {
      html += this.serialize(node);
    }
    return html;
  }

  #record(ranges: readonly MarkerRange[]): void {
    for (const range of ranges) {
      this.#sent.set(range.id, this.#html(range));
      this.#record(rangesIn(range.open.nextSibling, range.close));
    }
  }

  #diff(ranges: readonly MarkerRange[], changed: ChangedRegion[], pageChanges: readonly { before: string; after: string }[]): void {
    for (const range of ranges) {
      const html = this.#html(range);
      const previous = this.#sent.get(range.id);
      if (previous === html) {
        this.#diff(rangesIn(range.open.nextSibling, range.close), changed, pageChanges);
        continue;
      }
      if (previous !== undefined && pageChanges.length) {
        let before = previous, after = html;
        // The source delta carries scoped inner-page changes separately. Only
        // omit an enclosing HTML replacement when every other byte is equal.
        // Unique request-generation attributes make these exact owned extents.
        for (const [index, page] of pageChanges.entries()) {
          const token = `<!--aw:page-progress:${index}-->`;
          before = before.replaceAll(page.before, token); after = after.replaceAll(page.after, token);
        }
        if (before === after) { this.#record([range]); continue; }
      }
      // A range the browser never received has no target; its sent parent
      // already carried it.
      if (previous !== undefined) changed.push({ id: range.id, html });
      this.#record([range]);
    }
  }
}

/** Pending outcomes the response will still deliver; the browser must not refetch them. */
export function streamedState(state: SerializedDataState): SerializedDataState {
  return {
    ...state,
    sources: state.sources.map(record => record.snapshot.status === 'pending' ||
      record.snapshot.status === 'success' && isPageContent(record.snapshot.data) && record.snapshot.data.progress?.complete === false
      ? { ...record, snapshot: { ...record.snapshot, streamed: true } }
      : record),
  };
}

/** Reports source records whose snapshot differs from the last one sent. */
export class SourceDeltas {
  readonly #sent = new Map<string, string>();

  constructor(initial: SerializedDataState) {
    this.take(initial);
  }

  take(state: SerializedDataState): SerializedSourceRecord[] {
    return state.sources.filter(record => {
      const snapshot = JSON.stringify(record.snapshot);
      if (this.#sent.get(record.sourceId) === snapshot) return false;
      this.#sent.set(record.sourceId, snapshot);
      return true;
    });
  }
}

export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function inlineScript(source: string, nonce: string | undefined): string {
  const attribute = nonce === undefined ? '' : ` nonce="${escapeAttribute(nonce)}"`;
  return `<script${attribute}>${source}</script>`;
}

/**
 * Browser half of the protocol, sent once after the shell. `__awS(root, ids)`
 * reads the preceding data delta, then either patches the server DOM and the
 * root's payload (before mount) or hands the data to the mounted root.
 */
const CLIENT_STREAM = `(function(){var K=Symbol.for("auwla:stream");` +
  `function pages(state){state.sources.forEach(function(record){var value=record.snapshot.data,p=value&&value.progress;` +
  `if(record.contractId!=="aw-fetch/v1:page:1"||record.snapshot.status!=="success"||!p)return;` +
  `document.querySelectorAll("[data-aw-page-render]").forEach(function(root){` +
  `if(root.getAttribute("data-aw-page-render")!==p.id)return;var sequence=Number(root.getAttribute("data-aw-page-sequence"));` +
  `p.regions.forEach(function(region){if(region.sequence<=sequence)return;var walker=document.createTreeWalker(root,128),open,node,depth=0;` +
  // A numbered page region (compiler output) is the element after its marker, as in `swap`.
  // Before 2026-11-22 only marker ranges were looked for, so a compiled page's sections stayed
  // pending until the browser's program mounted.
  `if(region.id.charAt(0)==="["){while(node=walker.nextNode())if(node.data===region.id){open=node.nextSibling;` +
  `if(open&&open.nodeType===1){var numbered=document.createElement("template");numbered.innerHTML=region.html;` +
  `open.parentNode.removeChild(open);node.parentNode.replaceChild(numbered.content,node)}return}return}` +
  // `aw:g:` and its kin are five characters, then the region's id.
  `while(node=walker.nextNode()){if(!open){if(/^aw:[cgl]:/.test(node.data)&&node.data.slice(5)===region.id)open=node;continue}` +
  `if(/^aw:[rcgl]:/.test(node.data))depth++;else if(node.data==="/aw"){if(!depth)break;depth--}}` +
  `if(!open||!node||open.parentNode!==node.parentNode)return;var template=document.createElement("template");template.innerHTML=region.html;` +
  `while(open.nextSibling!==node)open.parentNode.removeChild(open.nextSibling);node.parentNode.insertBefore(template.content,node)});` +
  `root.setAttribute("data-aw-page-sequence",p.sequence)})})}` +
  `function find(selector,attribute,value,use){var list=document.querySelectorAll(selector);` +
  `for(var i=0;i<list.length;i++)if(list[i].getAttribute(attribute)===value)return use(list[i])}` +
  `function swap(id,template){var walker=document.createTreeWalker(document,128),open,node,depth=0;` +
  // A numbered region (`[N`, the compiler) is the element after its marker: the template holds
  // the marker and the element again.
  `if(id.charAt(0)==="["){while(node=walker.nextNode())if(node.data===id){open=node.nextSibling;` +
  `if(open&&open.nodeType===1){open.parentNode.removeChild(open);node.parentNode.replaceChild(template.content,node)}return}return}` +
  `while(node=walker.nextNode())if(/^aw:[cgl]:/.test(node.data)&&node.data.slice(5)===id){open=node;break}` +
  `if(!open)return;for(node=open.nextSibling;node;node=node.nextSibling){if(node.nodeType!==8)continue;` +
  `if(/^aw:[rcgl]:/.test(node.data))depth++;else if(node.data==="/aw"){if(!depth)break;depth--}}` +
  `if(!node)return;while(open.nextSibling!==node)open.parentNode.removeChild(open.nextSibling);` +
  `node.parentNode.insertBefore(template.content,node)}` +
  `function merge(root,state){find('script[type="application/aw+json"][data-aw-root]',"data-aw-root",root,function(script){` +
  `var payload=JSON.parse(script.textContent),target=payload.state||(payload.state={formatVersion:1,sources:[]});` +
  `state.sources.forEach(function(record){for(var i=0;i<target.sources.length;i++)` +
  `if(target.sources[i].sourceId===record.sourceId){target.sources[i]=record;return}target.sources.push(record)});` +
  `script.textContent=JSON.stringify(payload)})}` +
  `self.__awS=function(root,ids){var script=document.currentScript,delta=script&&script.previousElementSibling,` +
  `api=self[K],live=!!(api&&api.owns(root)),state;` +
  `if(delta&&delta.getAttribute("data-aw-delta")===root){state=JSON.parse(delta.textContent);delta.parentNode.removeChild(delta)}` +
  `if(state){if(live)api.deliver(root,state);else {pages(state);merge(root,state)}}` +
  `ids.forEach(function(id){find("template[data-aw-region]","data-aw-region",id,function(template){` +
  `if(!live)swap(id,template);template.parentNode.removeChild(template)})});` +
  `if(script)script.parentNode.removeChild(script)};` +
  `var self_=document.currentScript;if(self_)self_.parentNode.removeChild(self_)})()`;

export function streamBootstrap(nonce: string | undefined): string {
  return inlineScript(CLIENT_STREAM, nonce);
}

/** One settlement: changed region templates, their data, and the patch call. */
export function streamChunk(
  rootId: string,
  regions: readonly ChangedRegion[],
  sources: readonly SerializedSourceRecord[],
  nonce: string | undefined,
): string {
  const root = escapeAttribute(rootId);
  let html = '';
  for (const region of regions) {
    html += `<template data-aw-region="${escapeAttribute(region.id)}">${region.html}</template>`;
  }
  if (sources.length > 0) {
    const state: SerializedDataState = { formatVersion: 1, sources };
    html += `<script type="application/aw+json" data-aw-delta="${root}">` +
      `${escapeJsonForScriptTag(JSON.stringify(state))}</script>`;
  }
  const call = `__awS(${JSON.stringify(rootId)},${JSON.stringify(regions.map(region => region.id))})`;
  return html + inlineScript(escapeJsonForScriptTag(call), nonce);
}
