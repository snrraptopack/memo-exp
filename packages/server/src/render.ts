/** Renderer implementation stays independent of the public HTTP/response barrel. */
import { answerText } from '@auwla/data/internal';
import { stringTier, type ServerNode } from './view';
import { escapeJsonForScriptTag } from './json-script';
import { RenderSession, type RenderSettlement } from './session';
import type { ServerHeadTag } from '@auwla/runtime/server';
import type { RenderOptions, RenderPayload, RenderResult } from './index';
import type { ServerComponent } from './root-id';

/**
 * Stands for an answer whose text is known. Random, so nothing in a page's data can hold it. Made by
 * the first page: a Worker may not ask for a random number while it starts.
 */
let answerMark: string | undefined;

/** `JSON.stringify(payload)`, with each answer whose text is known (`answerText`) as that text. */
function payloadJson(payload: RenderPayload): string {
  const { state } = payload;
  const mark = answerMark ??= `auwla:answer:${crypto.randomUUID()}`;
  const texts: string[] = [];
  const sources = state?.sources.map((source) => {
    const { snapshot } = source;
    const text = snapshot.status === 'success' ? answerText(snapshot) : undefined;
    if (text === undefined || snapshot.status !== 'success') return source;
    texts.push(text);
    return { ...source, snapshot: { status: snapshot.status, data: mark, revalidate: snapshot.revalidate } };
  });
  if (state === undefined || sources === undefined || texts.length === 0) return JSON.stringify(payload);
  const [start, ...rest] = JSON.stringify({ ...payload, state: { ...state, sources } }).split(`"${mark}"`);
  return rest.reduce((json, part, index) => json + texts[index]! + part, start!);
}

export function createPayloadScriptTag(rootId:string,payload:RenderPayload):string {
  const safeJson=escapeJsonForScriptTag(payloadJson(payload));
  const safeRootId=rootId.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return `<script type="application/aw+json" data-aw-root="${safeRootId}">${safeJson}</script>`;
}
function serializeString(session:RenderSession,root:Node):string {
  return session.wrap(session.serialize(root as unknown as ServerNode));
}
/** A page given whole is written as text, unless the caller says otherwise (`RenderOptions.text`). */
export function asText(options:RenderOptions):RenderOptions {
  return options.text===undefined?{...options,text:true}:options;
}
/** Prepare routes, settle request data, and return request-isolated HTML and payload. */
export async function render(component:ServerComponent,options:RenderOptions={}):Promise<RenderResult> {
  return RenderSession.execute(component,asText(options),stringTier(),async session=>{
    await session.prepare();const root=session.mount();await session.settle();
    const html=serializeString(session,root), payload=session.payload();
    return {html,payload,scriptTag:session.carriesPayload?createPayloadScriptTag(session.rootId,payload):'',settlement:session.settlement,routeComponents:session.routeComponents(),head:session.pageHead(),
      ...(session.status===undefined?{}:{status:session.status})};
  });
}
/** A page rendered whole for a document, or as far as it came. */
export interface DocumentRender {
  /** Route components the page shows that a browser loads with their route (`RenderSession.routeComponents`). */
  routeComponents: readonly string[];
  /** The status a `$routed` asked for by returning an error response. */
  status: number | undefined;
  head: readonly ServerHeadTag[];
  /** The application's HTML and what its browser program needs, unless the render failed. */
  html: string;
  settlement: RenderSettlement | undefined;
  /** Why it failed after its route was prepared: the document is still sent, with status 500. */
  failure: { readonly error: unknown } | undefined;
}

/**
 * Renders a page that is sent once it is complete, as a text: nothing reads it before then, and two
 * streams, one inside the other, cost as much as a small page's render. Throws what stops a page
 * before its route is prepared (a redirect, a gate), which decides the whole answer.
 */
export async function renderForDocument(component:ServerComponent,options:RenderOptions):Promise<DocumentRender> {
  const page:DocumentRender={routeComponents:[],status:undefined,head:[],html:'',settlement:undefined,failure:undefined};
  let prepared=false;
  try {
    await RenderSession.execute(component,asText(options),stringTier(),async session=>{
      await session.prepare();
      page.status=session.status;
      page.routeComponents=session.routeComponents();
      prepared=true;
      const root=session.mount();
      // What a failure while the data loads leaves for the document.
      page.head=session.pageHead();
      await session.settle();
      // A title made of that data goes in the page too.
      page.head=session.pageHead();
      const html=serializeString(session,root);
      page.html=session.carriesPayload&&(options.markers===true||session.initialBindings)
        ?html+createPayloadScriptTag(session.rootId,session.payload())
        :html;
      page.settlement=session.settlement;
    });
  } catch(error) {
    if(!prepared) throw error;
    page.failure={error};
  }
  return page;
}
/** Synchronous shell only; routed preparation and request settlement need render(). */
export function renderToString(component:ServerComponent,options:Omit<RenderOptions,'mode'|'timeout'|'deadline'|'signal'>={}):string {
  return RenderSession.execute(component,options,stringTier(true),session=>{
    if(session.initialDelivery&&session.initialDelivery.html===undefined)throw new Error('auwla: request-only HTML requires asynchronous rendering');
    return serializeString(session,session.mount());
  });
}
