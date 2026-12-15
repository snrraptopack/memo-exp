/**
 * stream-regions.ts — out-of-order region streaming.
 *
 * After the shell is sent, the request render keeps running. Each element a program creates
 * carries its number (`<!--[N-->`, `runtime/src/adoption.ts`) and is a region the browser can
 * replace, so each settlement writes those regions again and sends the ones that changed,
 * outermost first, as `<template>` chunks in completion order. An inline script patches them into
 * place before the browser program mounts; afterwards the mounted root owns its DOM and only
 * receives the data. Until 2026-12-12 a page without numbers streamed its marker ranges (`aw:g:`)
 * instead, the old compiler's; a server program's comments are text in its views, so none was
 * ever found.
 */

import type { SerializedDataState, SerializedSourceRecord } from '@auwla/data';
import { escapeJsonForScriptTag } from './json-script';
import { isPageContent } from '@auwla/runtime';

export interface ChangedRegion {
  readonly id: string;
  readonly html: string;
}

/**
 * A node as streaming walks it: a server view (`view.ts`), which has no child nodes and gives its
 * root elements and its holes' contents as `streamParts`, or what those hold. A view's root element
 * carries its number as `creation`.
 */
export interface StreamNode {
  readonly nodeType: number;
  readonly firstChild: StreamNode | null;
  readonly nextSibling: StreamNode | null;
  readonly creation?: string;
  /** An element's namespace; HTML when absent. */
  readonly namespaceURI?: string;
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

/** Remembers each region as last sent and reports the ones that changed. */
export class RegionTracker {
  readonly #sent = new Map<string, string>();
  /** Each region's HTML with the numbered elements inside it left out. */
  readonly #sentOwn = new Map<string, string>();

  private readonly creationOf: (node: StreamNode) => string | undefined;

  /**
   * `numberOf` gives a node's number, `undefined` for one the render did not number: a page
   * without numbers has no region to stream. A view's root element carries its own.
   */
  constructor(
    private readonly root: StreamNode,
    private readonly serialize: (node: StreamNode) => string,
    numberOf: (node: StreamNode) => string | undefined,
  ) {
    this.creationOf = (node) => node.creation ?? numberOf(node);
    this.#recordCreations(this.#topCreations());
  }

  /**
   * The outermost numbered elements: the root itself when it is one. A component's root element
   * (`<main>`) is creation 0; before 2026-11-22 only the numbered elements inside it were
   * regions, so content a value slot put straight into it (a server page, shown when its first
   * frame arrived) changed no region and reached the browser only when the document ended.
   */
  #topCreations(): StreamNode[] {
    return this.root.nodeType === 1 && this.creationOf(this.root) !== undefined
      ? [this.root]
      : creationsIn(this.root, this.creationOf);
  }

  /** Changed regions, outermost first; a sent region carries its descendants. */
  changes(pageChanges: readonly { before: string; after: string }[] = []): ChangedRegion[] {
    const changed: ChangedRegion[] = [];
    this.#diffCreations(this.#topCreations(), changed, pageChanges);
    return changed;
  }

  /** A numbered element's HTML, and that HTML with each numbered element inside it held out. */
  #creationHtml(node: StreamNode): { html: string; own: string } {
    const html = this.serialize(node);
    let own = html;
    // Each inner element's HTML starts with its own unique number, so it occurs once.
    for (const inner of creationsIn(node, this.creationOf)) {
      own = own.replace(this.serialize(inner), `<!--${this.creationOf(inner)}-->`);
    }
    return { html, own };
  }

  #recordCreations(nodes: readonly StreamNode[]): void {
    for (const node of nodes) {
      const id = this.creationOf(node)!;
      const { html, own } = this.#creationHtml(node);
      this.#sent.set(id, html);
      this.#sentOwn.set(id, own);
      this.#recordCreations(creationsIn(node, this.creationOf));
    }
  }

  /**
   * An element whose own HTML changed is sent whole; one whose change is all inside its numbered
   * elements sends those instead, so a settled region replaces only itself. A region the browser
   * never received came inside a sent one.
   */
  #diffCreations(nodes: readonly StreamNode[], changed: ChangedRegion[], pageChanges: readonly { before: string; after: string }[]): void {
    for (const node of nodes) {
      const id = this.creationOf(node)!;
      const { html, own } = this.#creationHtml(node);
      const previous = this.#sent.get(id);
      if (previous === html) continue;
      if (previous !== undefined && sameApartFromPages(this.#sentOwn.get(id)!, own, pageChanges)) {
        // A progressive page's own regions travel in its source delta.
        this.#diffCreations(creationsIn(node, this.creationOf), changed, pageChanges);
        this.#sent.set(id, html);
        this.#sentOwn.set(id, own);
        continue;
      }
      if (previous !== undefined) changed.push({ id: `[${id}`, html: parsedInPlace(node, html) });
      this.#recordCreations([node]);
    }
  }

}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * A changed region's HTML as the browser parses it in a `<template>` (`CLIENT_STREAM`,
 * `runtime/src/page-regions.ts`): an svg element's inside an `<svg>`, since bare a `<g>` or a
 * `<circle>` parses as an HTML element, which draws nothing. A region's HTML starts with its
 * number, so the browser reads an element first as this wrapper and takes what it holds. Before
 * 2026-12-12 a region inside an `<svg>` stopped drawing once its data settled.
 */
function parsedInPlace(node: StreamNode, html: string): string {
  return node.namespaceURI === SVG_NAMESPACE ? `<svg>${html}</svg>` : html;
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
  // A region (`[N`) is the element after its marker, within `scope`: `content` holds the marker
  // and the element again, so a later chunk finds it too, inside an `<svg>` for an svg element
  // (`parsedInPlace`). A progressive page's regions are found in its own element, as a mounted
  // page finds them (`runtime/src/page-regions.ts`). Until 2026-12-12 marker ranges (`aw:g:`) were
  // looked for too, which a server program never sends. A row or column straight in a `<table>`
  // follows its marker inside the `<tbody>` or `<colgroup>` the parser opened, which holds the rows
  // after it too; one the program made has `^` in its number (`server/src/view.ts`).
  `function swap(scope,id,content){var walker=document.createTreeWalker(scope,128),node,open,first;` +
  `while(node=walker.nextNode())if(node.data===id){open=node.nextSibling;` +
  `if(open&&id.slice(-1)!="^"&&open.localName in{tbody:1,colgroup:1})open=open.firstChild;` +
  `if(open&&open.nodeType===1){first=content.firstChild;if(first.nodeType===1)content=first;` +
  `node.remove();open.replaceWith.apply(open,content.childNodes)}return}}` +
  `function pages(state){state.sources.forEach(function(record){var value=record.snapshot.data,p=value&&value.progress;` +
  `if(record.contractId!=="aw-fetch/v1:page:1"||record.snapshot.status!=="success"||!p)return;` +
  `document.querySelectorAll("[data-aw-page-render]").forEach(function(root){` +
  `if(root.getAttribute("data-aw-page-render")!==p.id)return;var sequence=Number(root.getAttribute("data-aw-page-sequence"));` +
  `p.regions.forEach(function(region){if(region.sequence<=sequence)return;var template=document.createElement("template");` +
  `template.innerHTML=region.html;swap(root,region.id,template.content)});` +
  `root.setAttribute("data-aw-page-sequence",p.sequence)})})}` +
  `function find(selector,attribute,value,use){var list=document.querySelectorAll(selector);` +
  `for(var i=0;i<list.length;i++)if(list[i].getAttribute(attribute)===value)return use(list[i])}` +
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
  `if(!live)swap(document,id,template.content);template.parentNode.removeChild(template)})});` +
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
